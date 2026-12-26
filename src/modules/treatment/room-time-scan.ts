// The worker's part of the time in the room (0542), apart from the commands so that the worker does not carry the sign-in code.
import type pg from "pg";
import { countEachTenant } from "../../lib/each-tenant";

/** Every few seconds: a target that is over is told once to the person who set it. */
export const runRoomTimeScan = (worker: pg.Pool | pg.ClientBase, now?: string) =>
  countEachTenant(worker, "treatment.room_time", `select treatment_target_scan_tenant($1, $2::timestamptz) as n`, now ?? null);
