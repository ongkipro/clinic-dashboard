// HYG-AUDIT-61: setup file of the seed config. scripts/ui-run.sh takes over the database's harness lifetime lock
// (pg_advisory_lock(hashtext(db))) when a seed is done. The seed's harness connection holds that lock until the worker ends, so
// the worker waits here until the runner's own lock request is queued (UI_HOLD_FLAG). Then the lock passes straight to the
// runner, and a parallel harness sweep never sees it free. It waits only when the seed wrote seed.json (it succeeded) and the
// runner asked for the handshake, for at most 60 s.
import { existsSync } from "node:fs";
import { afterAll } from "vitest";

afterAll(async () => {
  const flag = process.env.UI_HOLD_FLAG;
  if (!flag || !existsSync(`${process.env.UI_OUT}/seed.json`)) return;
  for (let i = 0; i < 600 && !existsSync(flag); i++) await new Promise((r) => setTimeout(r, 100));
});
