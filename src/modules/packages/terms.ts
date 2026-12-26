// What a package is sold with (package_create, 0098): the template's own validity, minimum DP and instalments, else the clinic's rule (SET-8,
// SET-9). A template without a validity does expire, after the clinic's number of days, so no page may call it unlimited.
import type pg from "pg";
import { settingValue } from "../settings/settings";

export type PackageDefaults = { days: number; dpPct: number | null; instalments: boolean };
export async function packageDefaults(db: pg.ClientBase): Promise<PackageDefaults> {
  const s = await settingValue<{ dp_minimum: number | null; cicilan: boolean }>(db, "SET-9");
  return { days: (await settingValue<number>(db, "SET-8")) ?? 365, dpPct: s?.dp_minimum ?? null, instalments: s?.cicilan ?? true };
}

const RULE = " (aturan klinik)";
/** The terms of one template in words and numbers; "(aturan klinik)" marks what follows the clinic's rule. */
export function packageTerms(t: { validityDays: number | null; minDpPct: number | null; installmentsAllowed: boolean }, d: PackageDefaults) {
  const days = t.validityDays ?? d.days;
  const pct = t.minDpPct ?? d.dpPct;
  return {
    days, dpPct: pct || null,
    validity: `${new Intl.NumberFormat("id-ID").format(days)} hari${t.validityDays === null ? RULE : ""}`,
    dpRule: t.minDpPct === null && pct ? RULE : "",
    instalments: t.installmentsAllowed ? "Boleh" : d.instalments ? `Boleh${RULE}` : "Tidak",
  };
}
