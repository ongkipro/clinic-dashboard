// The worker's part of Cek Kondisi Online (0518), apart from the commands so that the worker does not carry the sign-in code.
import type pg from "pg";
import { countEachTenant } from "../../../lib/each-tenant";

/** Every few minutes: a call or an answer past its time is told to doctors, responsible doctor and manager. */
export const runOnlineCheckScan = (worker: pg.Pool | pg.ClientBase, now?: string) =>
  countEachTenant(worker, "clinical.online_checks", `select online_check_scan_tenant($1, $2::timestamptz) as n`, now ?? null);
