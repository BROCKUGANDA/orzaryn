// ORZARYN — standalone worker entry (Phase 5).
// Boots the same in-process worker loop used by the web process, for
// Docker/compose topologies that run workers as separate containers.
// Canonical production remains the single Bun/systemd process (ADR-006);
// this entry exists so `infra/docker-compose.prod.yml` is runnable and
// honest. DB-claim leases make concurrent web+worker ticks safe.
import { startWorkers } from "../src/lib/events";
import { logger } from "../src/lib/logger";

const log = logger("worker-entry");
startWorkers();
log.info("worker.entry_started", { note: "DB-claim leases coordinate with the web process scheduler" });

// Keep the process alive; intervals drive the loop.
setInterval(() => {}, 60_000);
