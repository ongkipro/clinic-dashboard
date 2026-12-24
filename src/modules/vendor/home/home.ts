// Konsol Pengelola › Beranda, and what every page of the console shows around itself (VENDOR-PLAN 1 and 2; drizzle/0401). Both readers
// return ids, clinic and vendor staff names, states, codes, dates and counts (TEN-16); a block is null when no role held opens its page.
import type pg from "pg";
import { call, type ConsoleCall } from "../tenants/tenants";
import type { ClinicStage, HealthReason } from "../tenants/health";
import type { Matter } from "./labels";

export type Preparing = { id: string; name: string | null; state: "provisioning" | "onboarding"; stage: ClinicStage };
export type Trouble = { id: string; name: string | null; reasons: HealthReason[] };
export type Bill = { tenant_id: string; name: string | null; number: string; due: string; days: number };
export type OpenSession = { id: string; tenant_id: string; name: string | null; ends_at: string; mine: boolean };
export type Act = { id: string; at: string; actor: string | null; action: string; tenant: string | null; outcome: "success" | "denied"; reason: string | null };
export type Home = {
  at: string;
  queue: Matter[];
  clinics: { live: number; preparing: number; suspended: number; exit: number };
  preparing: Preparing[] | null;
  trouble: Trouble[] | null;
  bills: Bill[] | null;
  sessions: OpenSession[] | null;
  actions: Act[] | null;
};
export const readHome = (db: pg.Pool | pg.ClientBase, c: ConsoleCall) =>
  call<Home>(db, `select vendor_console_home($1, $2) as r`, [c.token, c.ip], { tenant: null });

export type Around = {
  todo: Record<string, number>; // kind → matters this person can act on (labels.ts)
  sessions: { id: string; tenant_id: string; name: string | null; ends_at: string | null }[]; // the caller's own running support sessions
  clinics: { id: string; name: string | null; state: string; codes: string[] }[];
};
export const readAround = (db: pg.Pool | pg.ClientBase, c: ConsoleCall) =>
  call<Around>(db, `select vendor_console_shell($1, $2) as r`, [c.token, c.ip], { tenant: null });
