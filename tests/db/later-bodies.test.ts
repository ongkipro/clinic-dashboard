// A function that a later migration writes again must keep every line of the body before it (wave 40: notice_done and treatment_room_list are written more than
// once from 0673 on). A line that goes on purpose stands here with its migration. No database.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FROM = 673;
/** What a migration takes out of the body before it, by a piece of the line. */
const GONE: Record<string, string[]> = {
  "0676 treatment_room_list": ["'booked', (SELECT jsonb_build_object(", "WHERE ap.tenant_id = v.tenant_id AND ap.id IN (SELECT v.appointment_id", "ORDER BY (ap.id = v.appointment_id) DESC NULLS LAST, ap.starts_at", "OR ho.staff_id IS NULL AND EXISTS (SELECT 1 FROM public.appointments ap"], // visit_booked_now
};
type Body = { tag: string; name: string; lines: string[] };
const bodies = (sql: string, tag: string): Body[] =>
  [...sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION\s+(?:public\.)?(\w+)\s*\([\s\S]*?(\$\w*\$)[\s\S]*?\2/g)].map((m) => ({
    tag, name: m[1], lines: m[0].split("\n").slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith("--")) }));
/** The lines of `a` that `b` no longer has, without those that go on purpose. */
const lost = (a: Body, b: Body) => a.lines.filter((l) => !b.lines.includes(l) && !(GONE[`${b.tag.slice(0, 4)} ${b.name}`] ?? []).some((x) => l.includes(x)));

describe("no later body loses a line of an earlier one", () => {
  const entries = (JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string }[] }).entries.filter((e) => e.idx >= FROM);
  const by = new Map<string, Body[]>();
  for (const e of entries) for (const b of bodies(readFileSync(`drizzle/${e.tag}.sql`, "utf8"), e.tag)) by.set(b.name, [...(by.get(b.name) ?? []), b]);
  const twice = [...by].filter(([, v]) => v.length > 1);

  it("finds the functions that are written more than once", () => {
    expect(twice.map(([n]) => n)).toEqual(expect.arrayContaining(["notice_done", "treatment_room_list"]));
  });
  it.each(twice)("%s", (_, v) => {
    for (let i = 1; i < v.length; i++) expect(lost(v[i - 1], v[i]), `${v[i - 1].tag} -> ${v[i].tag}`).toEqual([]);
  });
  it("sees a lost line", () => {
    const [a, b] = by.get("notice_done")!;
    expect(lost(a, { ...b, lines: b.lines.filter((l) => !l.includes("'room_time_over'")) })).toHaveLength(1);
  });
});
