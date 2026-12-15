import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import urllib.request

SOURCE = Path('/home/ubuntu/orz_deploy')
RELEASE = Path('/mnt/data/apps/orzaryn/releases/20261119-jsonld')
DROPIN = Path('/etc/systemd/system/orzaryn.service.d/90-jsonld-release.conf')


def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)


def health(port):
    with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/health', timeout=10) as response:
        data = json.load(response)
    assert data.get('status') in ('healthy', 'healthy-demo'), 'Unhealthy candidate'
    print(f'port={port} health={data["status"]}', flush=True)
    with urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=30) as response:
        html = response.read().decode()
    assert 'type="application/ld+json"' in html, 'Missing JSON-LD script type'
    print(f'port={port} landing JSON-LD type verified', flush=True)


def prepare():
    assert not RELEASE.exists(), 'Release already exists; refusing overwrite'
    RELEASE.mkdir(parents=True)
    os.chmod(RELEASE, 0o755)
    # Copy only application/build inputs, never runtime data or private files.
    files = ['package.json', 'package-lock.json', 'bun.lock', 'next.config.ts',
             'next-env.d.ts', 'tsconfig.json', 'postcss.config.mjs',
             'tailwind.config.ts', 'components.json', 'eslint.config.mjs']
    for name in files:
        if (SOURCE / name).is_file():
            shutil.copy2(SOURCE / name, RELEASE / name)
    def exclude(directory, names):
        return [name for name in names if name.startswith('.env') or
                name in ('node_modules', '.next', '.git', 'secrets', '.ssh') or
                name.endswith(('.pem', '.key', '.db', '.db-wal', '.db-shm'))]
    for name in ['src', 'public', 'scripts', 'prisma']:
        if (SOURCE / name).is_dir():
            shutil.copytree(SOURCE / name, RELEASE / name, ignore=exclude)
    layout = RELEASE / 'src/app/layout.tsx'
    original = layout.read_text()
    import re
    pattern = r'(<script)(\s+dangerouslySetInnerHTML=\{\{\s+__html: JSON\.stringify\(\{\s+"@context": "https://schema.org")'
    updated, count = re.subn(pattern, r'\1 type="application/ld+json"\2', original)
    assert count == 1, 'Expected exactly one untyped schema script'
    layout.write_text(updated)
    assert layout.read_text().replace(' type="application/ld+json"', '', 1) == original
    (RELEASE / 'node_modules').symlink_to(SOURCE / 'node_modules', target_is_directory=True)
    (RELEASE / 'tmp').mkdir()
    print('Prepared release; deployed layout differs ONLY by JSON-LD type', flush=True)
    print((RELEASE / 'next.config.ts').read_text(), flush=True)


def build():
    if (RELEASE / 'node_modules').is_symlink():
        (RELEASE / 'node_modules').unlink()
        shutil.copytree(SOURCE / 'node_modules', RELEASE / 'node_modules', symlinks=True)
    log = RELEASE / 'build.log'
    with log.open('w') as output:
        os.chmod(log, 0o600)
        result = subprocess.run(['/home/ubuntu/.bun/bin/bun', 'run', 'build'],
                                cwd=RELEASE, stdout=output, stderr=subprocess.STDOUT)
    print(f'build exit={result.returncode}; private log={log}', flush=True)
    assert result.returncode == 0, 'Build failed; private log retained'
    standalone = RELEASE / '.next/standalone'
    assert (standalone / 'server.js').is_file(), 'Standalone server not at expected path'
    shutil.copytree(RELEASE / 'public', standalone / 'public', dirs_exist_ok=True)
    shutil.copytree(RELEASE / '.next/static', standalone / '.next/static', dirs_exist_ok=True)
    print('Standalone public and static assets copied', flush=True)


def verify():
    env = dict(os.environ, PORT='3419', HOSTNAME='127.0.0.1')
    with (RELEASE / 'candidate.log').open('w') as output:
        os.chmod(RELEASE / 'candidate.log', 0o600)
        process = subprocess.Popen(['/home/ubuntu/.bun/bin/bun', '.next/standalone/server.js'],
                                   cwd=RELEASE, env=env, stdout=output, stderr=subprocess.STDOUT)
        try:
            for attempt in range(30):
                assert process.poll() is None, 'Candidate exited'
                try:
                    health(3419)
                    return
                except (OSError, AssertionError):
                    time.sleep(2)
            raise RuntimeError('Candidate health failed')
        finally:
            process.terminate()
            process.wait(timeout=20)


def activate():
    assert not DROPIN.exists(), 'Refusing to overwrite drop-in'
    run('systemctl', 'is-active', '--quiet', 'orzaryn.service')
    backup = RELEASE / 'original-unit.txt'
    with backup.open('w') as output:
        run('systemctl', 'cat', 'orzaryn.service', stdout=output)
    os.chmod(backup, 0o600)
    DROPIN.parent.mkdir(exist_ok=True)
    DROPIN.write_text(f'[Service]\nWorkingDirectory={RELEASE}\n')
    try:
        run('systemctl', 'daemon-reload')
        run('systemctl', 'restart', 'orzaryn.service')
        for attempt in range(30):
            try:
                health(3010)
                print('ACTIVATED; original unit and EnvironmentFile preserved', flush=True)
                return
            except (OSError, AssertionError):
                time.sleep(2)
        raise RuntimeError('Activated service failed health')
    except BaseException:
        DROPIN.unlink()
        run('systemctl', 'daemon-reload')
        run('systemctl', 'restart', 'orzaryn.service')
        print('ROLLED BACK to original working directory', flush=True)
        raise


if __name__ == '__main__':
    {'prepare': prepare, 'build': build, 'verify': verify, 'activate': activate}[sys.argv[1]]()