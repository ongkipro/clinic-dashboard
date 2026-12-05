// Worker probe (GAP-04, OBS-3, OBS-4): worker heartbeat age + domain-event outbox backlog, from ops_health_snapshot (drizzle/0180) on the
// clinic_app pool. APP_HOST only (src/lib/hosts.ts). Unauthenticated: { status: ok | degraded, check } with 200 / 503; counts and ages
// only with Authorization: Bearer $HEALTH_PROBE_TOKEN (src/lib/observability/probe.ts). No tenant, user or clinical data in any case.
import { connection } from "next/server";
import { probeResponse } from "../../../../lib/observability/probe";
import { appPool } from "../../../../modules/org/context/store";

export async function GET(req: Request) {
  await connection();
  return probeResponse("worker", req, appPool);
}
