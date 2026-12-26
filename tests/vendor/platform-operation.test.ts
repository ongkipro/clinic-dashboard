// v-run (drizzle/0399, 0400): Gangguan & Pengumuman, the access review of Tim, and Catatan Aktivitas without page views.
// - who may read, write and publish; a refusal is logged; a clinic session, an expired second factor and a person who left get nothing
// - a double press makes one draft; a stale version, a published text and a closed notice are never changed; history is append-only
// - TEN-17: a chosen clinic reads its notice, another clinic does not, and nothing planted in a clinic or in the internal record comes out
// - access is confirmed by another platform owner only, for exactly the roles shown, and is due again after 90 days.
// Synthetic data only.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { listVendorActions } from "../../src/modules/vendor/console/console";
import { deadline, TELL_CLINIC_HOURS } from "../../src/modules/vendor/notices/labels";
import { entryNotices, listNotices, type NoticeDraft, openNotices, readNotice, recordIncident, saveNotice, updateNotice } from "../../src/modules/vendor/notices/notices";
import { bootstrapVendor, createVendorStaff } from "../../src/modules/vendor/staff/staff";
import { confirmMemberAccess, listTeam, type TeamMember } from "../../src/modules/vendor/team/team";
import { gaps, unused } from "../../src/app/vendor/tim/model";
import { entryNoticeText } from "../../src/app/(auth)/entry-notice-text";
import { createHarness, type Harness, testPool } from "../rls/harness";

const IP = "203.0.113.62";
let h: Harness, owner: pg.Pool, db: pg.Pool, app: pg.Pool;
let n = 0;
type Who = { acc: string; tok: string; id: string };
let po: Who, po2: Who, onb: Who, sup: Who, fin: Who, aud: Who, gone: Who;
let A: string, B: string;
const as = (w: Who | string) => ({ token: typeof w === "string" ? w : w.tok, ip: IP });
const key = () => `k-${randomBytes(8).toString("hex")}`;
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const last = async () => (await h.admin.query(`select action, outcome, reason_code from vendor_actions order by seq desc limit 1`)).rows[0];
const account = async () => (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('V', $1, true) returning id`, [`po${++n}@klinikmu-sintetis.test`])).rows[0].id as string;
async function session(acc: string, ago = "0 minutes", surface = "vendor") {
  const tok = `po${++n}${randomBytes(12).toString("hex")}`;
  await h.admin.query(`insert into auth_session (user_id, token, expires_at, surface, second_factor_at) values ($1, $2, now() + interval '8 hours', $4, now() - $3::interval)`, [acc, tok, ago, surface]);
  return tok;
}
async function clinic(name: string) {
  const id = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [id, name]);
  return id;
}
const draft = (x: Partial<NoticeDraft> = {}): NoticeDraft => ({
  id: null, key: key(), version: null, kind: "incident", title: "Pembayaran QRIS terganggu", body: "Pembayaran lewat QRIS belum masuk. Terima tunai atau transfer dulu.",
  audience: "chosen", clinics: [A], parts: ["payment"], startsAt: at(-5), endsAt: null, ...x,
});
async function ok<T>(p: Promise<{ ok: true; data: T } | { ok: false; code: string; reason?: string }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
}
const reason = async (p: Promise<{ ok: boolean; reason?: string }>) => { const r = await p; return r.ok ? "ok" : r.reason; };
async function seenBy(tenant: string | null) {
  const c = await app.connect();
  try {
    await c.query("begin");
    if (tenant) await c.query(`select set_config('app.tenant_id', $1, true)`, [tenant]);
    return await openNotices(c);
  } finally { await c.query("rollback"); c.release(); }
}
const make = async (d: Partial<NoticeDraft> = {}, w: Who = po) => ok(saveNotice(db, as(w), draft(d)));

beforeAll(async () => {
  h = await createHarness();
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  db = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [VENDOR_GROUP_ROLE])), max: 4 }, VENDOR_GROUP_ROLE);
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 }, APP_GROUP_ROLE);
  const c = await owner.connect();
  try {
    const PO = await account();
    await bootstrapVendor(c, PO, "Pemilik Platform Satu", "203.0.113.0/24", "Kantor KlinikMu");
    const idOf = async (acc: string) => (await h.admin.query(`select id from vendor_staff where account_id = $1`, [acc])).rows[0].id as string;
    const person = async (name: string, roles: string[]): Promise<Who> => {
      const acc = await account();
      await createVendorStaff(c, { accountId: PO, ip: IP, mfaAt: new Date() }, acc, name, roles as never);
      return { acc, tok: await session(acc), id: await idOf(acc) };
    };
    po = { acc: PO, tok: await session(PO), id: await idOf(PO) };
    po2 = await person("Pemilik Platform Dua", ["platform_owner"]);
    onb = await person("Staf Penyiapan", ["onboarding"]);
    sup = await person("Staf Dukungan", ["support"]);
    fin = await person("Staf Keuangan", ["vendor_finance"]);
    aud = await person("Auditor", ["vendor_auditor"]);
    gone = await person("Sudah Keluar", ["support"]);
    await h.admin.query(`update vendor_staff set state = 'exited' where id = $1`, [gone.id]);
  } finally { c.release(); }
  A = await clinic("PT Klinik Alfa Sintetis");
  B = await clinic("PT Klinik Beta Sintetis");
}, 180_000);
afterAll(async () => { await Promise.all([db?.end(), app?.end(), owner?.end()]); await h?.close(); });

describe("Gangguan & Pengumuman: who may do what", () => {
  it("platform owner and support write; the other roles, a clinic session, an old second factor and a person who left are refused and nothing is made", async () => {
    const before = (await h.admin.query(`select count(*)::int c from platform_notices`)).rows[0].c;
    for (const w of [onb, fin, aud]) {
      expect(await reason(saveNotice(db, as(w), draft()))).toBe("role_not_held");
      expect(await last()).toEqual({ action: "notice_save", outcome: "denied", reason_code: "role_not_held" });
    }
    expect(await reason(saveNotice(db, as(gone), draft()))).not.toBe("ok");
    expect(await reason(saveNotice(db, as(await session(po.acc, "0 minutes", "app")), draft()))).toBe("no_session");
    expect(await reason(saveNotice(db, as(await session(po.acc, "11 minutes")), draft()))).not.toBe("ok");
    expect((await h.admin.query(`select count(*)::int c from platform_notices`)).rows[0].c).toBe(before);
    expect(await reason(saveNotice(db, as(sup), draft()))).toBe("ok");
  });
  it("the app role cannot call a console function, and neither role reads the tables", async () => {
    await expect(app.query(`select vendor_console_notices('a', 'b')`)).rejects.toMatchObject({ code: "42501" });
    for (const p of [app, db]) for (const t of ["platform_notices", "platform_notice_updates", "platform_notice_clinics", "vendor_access_reviews"]) {
      await expect(p.query(`select * from ${t}`), t).rejects.toMatchObject({ code: "42501" });
    }
  });
  it("a draft is seen by its two roles only; a published one by every role, the personal-data record not by Penyiapan and Keuangan", async () => {
    const d = await make();
    expect((await ok(listNotices(db, as(sup)))).rows.some((r) => r.id === d.id)).toBe(true);
    expect((await ok(listNotices(db, as(aud)))).rows.some((r) => r.id === d.id)).toBe(false);
    expect(await reason(readNotice(db, as(fin), d.id))).toBe("not_found");
    const p = await ok(updateNotice(db, as(sup), d.id, d.version, "investigating", "", null));
    await ok(recordIncident(db, as(sup), d.id, p.version, { personal: true, knownAt: at(-3), toldAt: at(-1), toldHow: "telepon", toldTo: "Penanggung jawab Alfa" }));
    for (const w of [onb, fin]) expect(JSON.stringify(await ok(readNotice(db, as(w), d.id)))).not.toMatch(/Penanggung jawab Alfa|personal_data/);
    for (const w of [po, sup, aud]) expect((await ok(readNotice(db, as(w), d.id))).notice.told_to).toBe("Penanggung jawab Alfa");
  });
  it("support cannot publish to every clinic; a platform owner can", async () => {
    const d = await make({ audience: "all", clinics: [], kind: "announcement", title: "Fitur baru tersedia", endsAt: at(600) }, sup);
    expect(await reason(updateNotice(db, as(sup), d.id, d.version, "published", "", null))).toBe("publish_all_owner_only");
    expect(await reason(updateNotice(db, as(po), d.id, d.version, "published", "", null))).toBe("ok");
    expect((await seenBy(B)).map((x) => x.id)).toContain(d.id);
  });
});

describe("Gangguan & Pengumuman: what is written", () => {
  it("the same key twice, also at the same time, is one draft; the same key with another text is refused", async () => {
    const x = draft({ title: "Ditekan dua kali" });
    const [a, b] = await Promise.all([ok(saveNotice(db, as(po), x)), ok(saveNotice(db, as(po), x))]);
    expect(a.id).toBe(b.id);
    expect((await h.admin.query(`select count(*)::int c from platform_notices where title = 'Ditekan dua kali'`)).rows[0].c).toBe(1);
    expect(await reason(saveNotice(db, as(po), { ...x, title: "Judul lain" }))).toBe("key_reused");
  });
  it("the same key with other clinics, parts or times is refused, never answered as saved (0435)", async () => {
    const x = draft({ title: "Jawaban hilang di jalan", clinics: [A], parts: ["payment"] });
    const first = await ok(saveNotice(db, as(po), x));
    expect((await ok(saveNotice(db, as(po), x))).id).toBe(first.id);
    for (const other of [{ clinics: [A, B] }, { clinics: [B] }, { parts: ["payment", "print"] }, { startsAt: at(-60) }, { endsAt: at(60) }]) {
      expect(await reason(saveNotice(db, as(po), { ...x, ...other })), JSON.stringify(Object.keys(other))).toBe("key_reused");
    }
    expect((await ok(readNotice(db, as(po), first.id))).notice.clinics.map((c) => c.id)).toEqual([A]);
  });
  it("news on an announcement that ended needs a new end, or no clinic would read it (0435)", async () => {
    const d = await make({ kind: "announcement", title: "Sudah berakhir", clinics: [B], startsAt: at(-10), endsAt: at(10) });
    const p = await ok(updateNotice(db, as(po), d.id, d.version, "published", "", null));
    await h.admin.query(`update platform_notices set ends_at = now() - interval '1 minute' where id = $1`, [d.id]);
    expect(await reason(updateNotice(db, as(po), d.id, p.version, "published", "Kabar yang tidak terbaca", null))).toBe("invalid_notice_end");
    const again = await ok(updateNotice(db, as(po), d.id, p.version, "published", "Diperpanjang satu jam", at(60)));
    expect((await seenBy(B)).find((x) => x.id === d.id)?.news).toBe("Diperpanjang satu jam");
    expect(await reason(updateNotice(db, as(po), d.id, again.version, "done", "Selesai", null))).toBe("ok");
  });
  it("planned work runs from its start on, a thrown away draft takes no record, line ends are no text (0435)", async () => {
    const m = await make({ kind: "maintenance", startsAt: at(60), endsAt: at(120) });
    const mp = await ok(updateNotice(db, as(po), m.id, m.version, "scheduled", "", null));
    expect(await reason(updateNotice(db, as(po), m.id, mp.version, "running", "Sudah mulai", null))).toBe("notice_not_started");
    const d = await make();
    const w = await ok(updateNotice(db, as(sup), d.id, d.version, "withdrawn", "", null));
    expect(await reason(recordIncident(db, as(sup), d.id, w.version, { personal: true, knownAt: at(-3), toldAt: null, toldHow: null, toldTo: null }))).toBe("notice_not_a_step");
    expect(await reason(saveNotice(db, as(po), draft({ body: "\n".repeat(12) })))).toBe("invalid_notice_body");
    // the longest text with a line end behind it is stored without it, never a failed command
    const long = await make({ body: `${"a".repeat(1000)}\n`, title: "Teks terpanjang" });
    const lp = await ok(updateNotice(db, as(po), long.id, long.version, "investigating", "\n", null));
    const lu = await ok(updateNotice(db, as(po), long.id, lp.version, "monitoring", `\n${"b".repeat(1000)}\n`, null));
    await ok(recordIncident(db, as(po), long.id, lu.version, { personal: true, knownAt: at(-3), toldAt: at(-2), toldHow: "email", toldTo: `${"c".repeat(200)}\n` }));
    const read = await ok(readNotice(db, as(po), long.id));
    expect([read.notice.body.length, read.notice.told_to?.length, read.updates.find((u) => u.state === "monitoring" && u.body)?.body?.length]).toEqual([1000, 200, 1000]);
  });
  it("names what is missing: title, text, clinic, start, end", async () => {
    const bad = async (d: Partial<NoticeDraft>) => reason(saveNotice(db, as(po), draft(d)));
    expect(await bad({ title: "x" })).toBe("invalid_notice_title");
    expect(await bad({ body: "pendek" })).toBe("invalid_notice_body");
    expect(await bad({ body: "Teks dengan arah terbalik \u202E di dalam" })).toBe("invalid_notice_body");
    expect(await bad({ clinics: [] })).toBe("invalid_notice_clinics");
    expect(await bad({ clinics: ["00000000-0000-4000-8000-000000000001"] })).toBe("invalid_notice_clinics");
    expect(await bad({ startsAt: at(60) })).toBe("invalid_notice_start");
    expect(await bad({ kind: "maintenance" })).toBe("invalid_notice_end");
  });
  it("a stale version, a published text and a closed notice are refused; news and the end are added", async () => {
    const d = await make();
    const d2 = await ok(saveNotice(db, as(po), draft({ id: d.id, version: d.version, title: "Judul diperbaiki" })));
    expect(await reason(saveNotice(db, as(sup), draft({ id: d.id, version: d.version })))).toBe("stale_notice");
    const p = await ok(updateNotice(db, as(po), d.id, d2.version, "investigating", "", null));
    expect(await reason(saveNotice(db, as(po), draft({ id: d.id, version: p.version })))).toBe("notice_published");
    expect(await reason(updateNotice(db, as(po), d.id, p.version, "monitoring", "", null))).toBe("invalid_notice_update");
    expect(await reason(updateNotice(db, as(po), d.id, d2.version, "monitoring", "Kabar lama", null))).toBe("stale_notice");
    const m = await ok(updateNotice(db, as(po), d.id, p.version, "monitoring", "QRIS sudah kembali, masih dipantau.", null));
    expect((await seenBy(A)).find((x) => x.id === d.id)).toMatchObject({ title: "Judul diperbaiki", state: "monitoring", news: "QRIS sudah kembali, masih dipantau." });
    const e = await ok(updateNotice(db, as(po), d.id, m.version, "done", "Gangguan selesai.", null));
    expect((await seenBy(A)).some((x) => x.id === d.id)).toBe(false);
    expect(await reason(updateNotice(db, as(po), d.id, e.version, "investigating", "Buka lagi", null))).toBe("notice_closed");
    expect((await ok(readNotice(db, as(po), d.id))).updates.map((u) => u.state)).toEqual(["done", "monitoring", "investigating"]);
  });
  it("history stays: the owner of the tables cannot delete a published notice or change its text or an update", async () => {
    const d = await make();
    await ok(updateNotice(db, as(po), d.id, d.version, "investigating", "Kabar pertama", null));
    await expect(h.admin.query(`delete from platform_notices where id = $1`, [d.id])).rejects.toMatchObject({ code: "42501" });
    await expect(h.admin.query(`update platform_notices set body = 'Teks lain sekali' where id = $1`, [d.id])).rejects.toMatchObject({ code: "42501" });
    await expect(h.admin.query(`update platform_notice_updates set body = 'Lain' where notice_id = $1`, [d.id])).rejects.toMatchObject({ code: "42501" });
    await expect(h.admin.query(`delete from platform_notice_updates where notice_id = $1`, [d.id])).rejects.toMatchObject({ code: "42501" });
  });
  it("the personal-data record: only an incident, a full answer, times in order", async () => {
    const m = await make({ kind: "maintenance", startsAt: at(60), endsAt: at(120) });
    const mp = await ok(updateNotice(db, as(po), m.id, m.version, "scheduled", "", null));
    const no = { personal: false, knownAt: null, toldAt: null, toldHow: null, toldTo: null };
    expect(await reason(recordIncident(db, as(po), m.id, mp.version, no))).toBe("notice_not_a_step");
    const d = await make();
    const p = await ok(updateNotice(db, as(po), d.id, d.version, "investigating", "", null));
    expect(await reason(recordIncident(db, as(po), d.id, p.version, { ...no, personal: true }))).toBe("invalid_notice_known");
    expect(await reason(recordIncident(db, as(po), d.id, p.version, { ...no, personal: true, knownAt: at(-1), toldAt: at(-2), toldHow: "email", toldTo: "Owner" }))).toBe("invalid_notice_told");
    expect(await reason(recordIncident(db, as(po), d.id, p.version, { ...no, personal: true, knownAt: at(-1) }))).toBe("ok");
    expect(new Date(deadline(at(0), TELL_CLINIC_HOURS)).getTime() - Date.now()).toBeGreaterThan(23.9 * 3_600_000);
  });
});

describe("TEN-17: a notice reaches its clinic and nobody else", () => {
  it("the chosen clinic reads it, another clinic and a connection without a clinic do not; no name, clinic or internal record is in it", async () => {
    const d = await make({ title: "Hanya untuk Alfa" });
    expect((await seenBy(A)).some((x) => x.id === d.id)).toBe(false); // a draft
    const p = await ok(updateNotice(db, as(sup), d.id, d.version, "identified", "", null));
    await ok(recordIncident(db, as(sup), d.id, p.version, { personal: true, knownAt: at(-3), toldAt: at(-2), toldHow: "whatsapp", toldTo: "Rahasia Internal" }));
    const mine = (await seenBy(A)).find((x) => x.id === d.id)!;
    expect(Object.keys(mine).sort()).toEqual(["body", "ends_at", "id", "kind", "news", "news_at", "parts", "starts_at", "state", "title"]);
    expect(JSON.stringify(mine)).not.toMatch(/Rahasia Internal|Staf Dukungan|PT Klinik/);
    expect((await seenBy(B)).some((x) => x.id === d.id)).toBe(false);
    expect(await seenBy(null)).toEqual([]);
  });
  it("planned work and an announcement leave by themselves at their end", async () => {
    const d = await make({ kind: "announcement", title: "Pengumuman pendek", clinics: [B], startsAt: at(-10), endsAt: at(10) });
    await ok(updateNotice(db, as(po), d.id, d.version, "published", "", null));
    expect((await seenBy(B)).some((x) => x.id === d.id)).toBe(true);
    await h.admin.query(`update platform_notices set ends_at = now() - interval '1 minute' where id = $1`, [d.id]);
    expect((await seenBy(B)).some((x) => x.id === d.id)).toBe(false);
  });
});

describe("Tim: access is confirmed again every 90 days", () => {
  const member = async (id: string) => (await ok(listTeam(db, as(po)))).staff.find((m) => m.id === id)!;
  const reviews = async (id: string) => (await h.admin.query(`select count(*)::int c from vendor_access_reviews where staff_id = $1`, [id])).rows[0].c as number;
  it("another platform owner confirms; never oneself, another role, with roles that changed, or for a person who left", async () => {
    for (const w of [onb, sup, fin, aud]) expect(await reason(confirmMemberAccess(db, as(w), po2.id, ["platform_owner"]))).toBe("role_not_held");
    expect(await reason(confirmMemberAccess(db, as(po), po.id, ["platform_owner"]))).toBe("self_change");
    expect(await reason(confirmMemberAccess(db, as(po), sup.id, ["support", "onboarding"]))).toBe("stale_roles");
    expect(await reason(confirmMemberAccess(db, as(po), gone.id, ["support"]))).toBe("vendor_staff_inactive");
    expect(await reviews(sup.id)).toBe(0);
    await Promise.all([ok(confirmMemberAccess(db, as(po), sup.id, ["support"])), ok(confirmMemberAccess(db, as(po2), sup.id, ["support"]))]);
    await ok(confirmMemberAccess(db, as(po), sup.id, ["support"])); // pressed again: the same confirmation
    expect(await reviews(sup.id)).toBe(2);
    expect(await member(sup.id)).toMatchObject({ review_due: false, reviewed_at: expect.any(String) });
    await expect(h.admin.query(`delete from vendor_access_reviews where staff_id = $1`, [sup.id])).rejects.toMatchObject({ code: "42501" });
  });
  it("two presses at the same moment are one confirmation (0435)", async () => {
    const before = await reviews(aud.id);
    await Promise.all([1, 2, 3].map(() => ok(confirmMemberAccess(db, as(po), aud.id, ["vendor_auditor"]))));
    expect(await reviews(aud.id)).toBe(before + 1);
  });
  it("due 90 days after the start or the last confirmation", async () => {
    const due = async (id: string, days: number) => {
      await h.admin.query("begin");
      try {
        await h.admin.query("set local session_replication_role = replica");
        await h.admin.query(`update vendor_staff set created_at = now() - make_interval(days => $2) where id = $1`, [id, days]);
        return (await h.admin.query(`select vendor_access_review_due($1) d`, [id])).rows[0].d as boolean;
      } finally { await h.admin.query("rollback"); }
    };
    expect(await due(fin.id, 89)).toBe(false);
    expect(await due(fin.id, 91)).toBe(true);
    expect(await due(sup.id, 91)).toBe(false); // confirmed above
  });
  it("the page names unused access and an approval that nobody can give", () => {
    const now = new Date("2026-12-24T00:00:00Z");
    const m = (x: Partial<TeamMember>) => ({ state: "active", totp: true, roles: ["platform_owner"], since: "2026-01-01T00:00:00Z", last_seen: null, ...x }) as TeamMember;
    expect(unused(m({ last_seen: "2026-12-01T00:00:00Z" }), now)).toBe(false);
    expect(unused(m({ last_seen: "2026-11-01T00:00:00Z" }), now)).toBe(true);
    expect(unused(m({}), now)).toBe(true);
    expect(gaps([m({}), m({ totp: false })])).toHaveLength(2);
    expect(gaps([m({}), m({}), m({ roles: ["vendor_finance"] })])).toEqual([]);
  });
});

describe("Catatan Aktivitas: changes and refusals first", () => {
  it("leaves out opened pages, keeps every refusal, and shows all on request", async () => {
    await listNotices(db, as(po));
    await reason(saveNotice(db, as(fin), draft()));
    const few = await listVendorActions(db, as(aud), { limit: 200, changesOnly: true });
    const all = await listVendorActions(db, as(aud), { limit: 200 });
    if (!few.ok || !all.ok) throw new Error("refused");
    expect(few.data.rows.filter((r) => r.outcome === "success" && /_read$|^console_/.test(r.action))).toEqual([]);
    expect(few.data.rows.some((r) => r.outcome === "denied")).toBe(true);
    expect(few.data.rows.some((r) => r.action === "access_review")).toBe(true);
    expect(all.data.rows.length).toBeGreaterThan(few.data.rows.length);
  });
});

describe("before the sign-in (0416): what anybody may read on /masuk", () => {
  const publish = async (d: Partial<NoticeDraft>, state: string) => {
    const x = await make({ audience: "all", clinics: [], parts: ["sign_in"], ...d });
    await ok(updateNotice(db, as(po), x.id, x.version, state, "", null));
    return x.id;
  };
  const shown = async () => (await entryNotices(app)).map((r) => r.id);
  it("shows a gangguan or pemeliharaan for every clinic, title and time only, and nothing of a chosen clinic", async () => {
    const chosen = await publish({ audience: "chosen", clinics: [A], title: "Khusus satu klinik" }, "investigating");
    const other = await publish({ parts: ["satusehat"], title: "SATUSEHAT lambat" }, "investigating");
    const news = await publish({ kind: "announcement", parts: [], startsAt: at(-5), endsAt: at(60), title: "Kabar biasa" }, "published");
    const far = await publish({ kind: "maintenance", startsAt: at(3 * 24 * 60), endsAt: at(3 * 24 * 60 + 60), title: "Pekan depan" }, "scheduled");
    const draftOnly = (await make({ audience: "all", clinics: [], parts: [], title: "Masih draf" })).id;
    for (const id of [chosen, other, news, far, draftOnly]) expect(await shown()).not.toContain(id);
    const soon = await publish({ kind: "maintenance", parts: ["app"], startsAt: at(60), endsAt: at(120), title: "Pemeliharaan malam ini" }, "scheduled");
    const down = await publish({ title: "Kode masuk ditolak", body: "Isi yang hanya untuk staf." }, "investigating");
    const rows = await entryNotices(app);
    expect(rows.map((r) => r.id)).toEqual([down, soon]);
    expect(Object.keys(rows[0]).sort()).toEqual(["ends_at", "id", "kind", "starts_at", "state", "title"]);
    expect(entryNoticeText(rows[0])).toMatchObject({ head: "Gangguan: Kode masuk ditolak" });
    expect(entryNoticeText(rows[1]).when).toMatch(/ WIB sampai .* WIB\.$/);
    const v = (await h.admin.query(`select version from platform_notices where id = $1`, [down])).rows[0].version;
    await ok(updateNotice(db, as(po), down, v, "done", "Sudah pulih.", null));
    expect(await shown()).toEqual([soon]);
  });
});
