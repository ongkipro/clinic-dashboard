// Backup probe (GAP-04, OBS-4 "backup missing > 26 h", DR-1): age of the last backup the backup job recorded (ops_record_backup,
// OBSERVABILITY.md backup-stale) and the WAL archiver's failure state. "off" (200) while OPS_BACKUP_MAX_AGE_HOURS is unset. Same output and token
// rules as /api/health/worker; APP_HOST only.
import { connection } from "next/server";
import { probeResponse } from "../../../../lib/observability/probe";
import { appPool } from "../../../../modules/org/context/store";

export async function GET(req: Request) {
  await connection();
  return probeResponse("backup", req, appPool);
}
