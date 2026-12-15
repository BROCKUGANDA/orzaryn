const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const root = path.resolve(__dirname, "..");
const local = createRequire(path.join(root, "package.json"));
const website = createRequire("D:/AI AZIMARA(AAA)/website/package.json");
process.env.PLAYWRIGHT_BROWSERS_PATH ||= "D:/AI AZIMARA(AAA)/website/.cache/ms-playwright";
const { chromium } = website("playwright");
const ts = local("typescript");
const { renderToStaticMarkup } = local("react-dom/server");
const { createElement } = local("react");

async function main() {
  const source = fs.readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });
  assert.equal(compiled.diagnostics.length, 0);
  const exports = {};
  vm.runInNewContext(compiled.outputText, {
    exports,
    process: { env: {} },
    URL,
    require: (name) => name.endsWith(".css") ? {} :
      name === "@/components/ui/toaster" ? { Toaster: () => null } : local(name),
  });
  const markup = renderToStaticMarkup(createElement(exports.default, { children: null }));
  const script = markup.match(/<script\b[^>]*>[\s\S]*?@context[\s\S]*?<\/script>/)[0];
  const browser = await chromium.launch({ headless: true });
  let failures = 0;
  try {
    for (const width of [390, 768, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push({ message: error.message, stack: error.stack }));
      if (!process.argv.includes("--live")) {
        await page.route("https://orzaryn.aiazimara.com/", async (route) => {
          const response = await route.fetch();
          const html = await response.text();
          const pattern = /<script\b[^>]*>\s*\{"@context":"https:\/\/schema.org"[\s\S]*?<\/script>/;
          assert.match(html, pattern, "Live structured-data script must be found");
          await route.fulfill({ response, body: html.replace(pattern, () => script) });
        });
      }
      await page.goto("https://orzaryn.aiazimara.com/", { waitUntil: "networkidle" });
      const data = await page.locator("script").evaluateAll((scripts) => scripts
        .filter((script) => script.textContent.startsWith('{"@context"'))
        .map((script) => ({ type: script.type, text: script.textContent })));
      console.log(JSON.stringify({ mode: process.argv.includes("--live") ? "live" : "rendered-layout", width, errors, structuredData: data.map(({ type, text }) => ({ type, prefix: text.slice(0, 100) })) }));
      try {
        assert.deepEqual(errors, [], "No uncaught browser errors");
        assert.equal(data.length, 1);
        assert.equal(data[0].type, "application/ld+json");
        assert.equal(JSON.parse(data[0].text)["@graph"].length, 3);
      } catch (error) {
        failures++;
        console.error(error.message);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
  assert.equal(failures, 0, `${failures} viewport(s) failed`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });