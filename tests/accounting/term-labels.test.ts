// Every movement of a sub-ledger is shown in plain words: Ringkasan Keuangan and Piutang & Kewajiban once showed "opening_reversed" to the owner.
// Read from the newest body of subledger_movements, so a new kind of movement without a label fails here.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { termLabel } from "../../src/app/(app)/keuangan/kewajiban/labels";

it("each movement term of the newest subledger_movements has an Indonesian label", () => {
  const file = readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort().reverse().find((f) => /FUNCTION public\.subledger_movements\(/.test(readFileSync(`drizzle/${f}`, "utf8")))!;
  const sql = readFileSync(`drizzle/${file}`, "utf8");
  const body = sql.slice(sql.lastIndexOf("FUNCTION public.subledger_movements("));
  const end = body.indexOf("$function$", body.indexOf("$function$") + 10);
  const terms = new Set([...body.slice(0, end > 0 ? end : undefined).matchAll(/SELECT '[a-z_]+', '([a-z_]+)',/g)].map((m) => m[1]));
  // the states of a DP and the kinds of a balance entry are handed on as they are
  for (const t of ["forfeited", "refunded", "opening_reversed", "opening_reversal", "opening_balance"]) terms.add(t);
  expect(terms.size).toBeGreaterThan(30);
  expect([...terms].filter((t) => termLabel(t) === t)).toEqual([]);
});
