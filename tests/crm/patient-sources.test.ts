// x-b-growth (0377): "Tahu klinik dari mana?" with its history, the fallbacks (lead, booking link), and the counts of Laporan Atribusi: new patients per source and the
// funnel per campaign with its sales. Refusals of role and clinic, double submit. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { channelLink, normalizeSourceHint, sourceTag } from "../../src/modules/public-site/booking/model";
import { keepChannel, siteLinks } from "../../src/modules/public-site/links";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../src/modules/cashier/kasir/kasir";
import { createLead, saveCampaign } from "../../src/modules/crm/leads/leads";
import { type GrowthCounts, growthCounts, recordSource, sourceOf } from "../../src/modules/crm/sources/sources";
import type { PatientSource } from "../../src/modules/crm/sources/labels";
import { kpi } from "../../src/modules/reporting/dashboards/dashboards";
import { dayAt, key, type P, packageWorld, why } from "../packages/package-world";

let w: Awaited<ReturnType<typeof packageWorld>>;
let MK: P, CS: P, item: string;
const F = { from: dayAt(-1), to: dayAt(0), branchId: null as string | null };
const patient = () => w.patient(w.A, w.A.b1);
const say = (by: P, patientId: string, source: PatientSource | null, k = key(), leadId?: string) => w.as(by, (db) => recordSource(db, k, { patientId, source, leadId }));
const read = (by: P, pid: string) => w.as(by, (db) => sourceOf(db, pid)).then((x) => x!);
const counts = (by: P, f = F) => w.as(by, (db) => growthCounts(db, f)).then((x) => x!);
const of = (g: GrowthCounts, s: string | null) => g.new_patients.find((x) => x.source === s)?.patients ?? 0;
async function sale(pid: string) {
  const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: item, quantity: 1 }]));
  await w.as(w.FO, (db) => receivePayment(db, key(), invoiceId, [{ method: "cash", amount: 600_000, cashTendered: 600_000 }]));
  const l = (await w.h.admin.query(`select line_total - vat_amount as n from invoice_lines where invoice_id = $1`, [invoiceId])).rows[0];
  return Number(l.n);
}

beforeAll(async () => {
  w = await packageWorld();
  MK = await w.person(w.A, "marketing");
  CS = await w.person(w.A, "central_cs");
  item = w.facial; // Rp600.000
}, 300_000);
afterAll(() => w?.close());

describe("Sumber pasien", () => {
  it("is optional, corrected with history, and taken off again", async () => {
    const pid = await patient();
    expect(await read(w.FO, pid)).toEqual({ source: null, basis: null, history: [] });
    await say(w.FO, pid, "instagram");
    await say(CS, pid, "tiktok");
    const r = await read(w.OWN, pid);
    expect(r).toMatchObject({ source: "tiktok", basis: "recorded" });
    expect(r.history.map((h) => [h.source, h.until === null])).toEqual([["tiktok", true], ["instagram", false]]);
    await say(w.FO, pid, null);
    expect(await read(w.FO, pid)).toMatchObject({ source: null, basis: null });
    await expect(w.h.admin.query(`delete from patient_sources where patient_id = $1`, [pid])).rejects.toThrow(/never deleted/);
    await expect(w.h.admin.query(`update patient_sources set source = 'ads' where patient_id = $1`, [pid])).rejects.toThrow(/keeps what was recorded/);
  });

  it("a double submit writes one row; the same answer again writes none", async () => {
    const pid = await patient(), k = key();
    const one = await say(w.FO, pid, "google", k);
    expect(await say(w.FO, pid, "google", k)).toEqual({ sourceId: one.sourceId, replayed: true });
    expect((await say(w.FO, pid, "google")).sourceId).toBe(one.sourceId);
    expect((await w.h.admin.query(`select count(*)::int n from patient_sources where patient_id = $1`, [pid])).rows[0].n).toBe(1);
  });

  it("comes from the lead when nobody wrote it down; a written answer wins", async () => {
    const pid = await patient();
    const { leadId } = await w.as(CS, (db) => createLead(db, key(), { source: "ads", branchId: w.A.b1, patientId: pid }));
    expect(await read(w.FO, pid)).toMatchObject({ source: "ads", basis: "lead", history: [] });
    await say(CS, pid, "referral", key(), leadId);
    expect(await read(w.FO, pid)).toMatchObject({ source: "referral", basis: "recorded" });
    expect(await why(say(w.FO, pid, "ads", key(), leadId))).toMatch(/^ERR_NOT_FOUND/); // the desk does not read leads
  });

  it("a merged patient is one person: a new answer or taking it off ends the answers of both records", async () => {
    const [one, two] = [await patient(), await patient()];
    await say(w.FO, two, "instagram");
    await w.h.admin.query(`alter table patient_merges disable trigger patient_merges_guard`);
    await w.h.admin.query(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Data ganda sintetis', $4, 'records_officer')`, [w.A.tenantId, one, two, w.FO.staffId]);
    await w.h.admin.query(`alter table patient_merges enable always trigger patient_merges_guard`);
    expect(await read(w.FO, one)).toMatchObject({ source: "instagram", basis: "recorded" });
    await say(w.FO, one, "tiktok");
    expect((await read(w.FO, one)).history.map((h) => [h.source, h.until === null])).toEqual([["tiktok", true], ["instagram", false]]);
    await say(w.FO, two, null); // the old record leads to the same person
    expect(await read(w.FO, one)).toMatchObject({ source: null, basis: null });
  });

  it("an online booking after the first visit is not where the patient came from; before it, it is", async () => {
    const book = (pid: string, at: string) => w.h.admin.query("set session_replication_role = replica").then(() => w.h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, channel, source, state, starts_at, ends_at, created_at, created_by, created_as)
      values ($1, $2, $3, $4, $5, 'online', 'situs-tiktok', 'booked', now() + interval '3 days', now() + interval '3 days 1 hour', ${at}, $5, 'fo_cashier')`, [w.A.tenantId, w.A.b1, pid, key(), w.FO.staffId])).finally(() => w.h.admin.query("set session_replication_role = origin"));
    const [walked, booked] = [await patient(), await patient()];
    await w.visit(walked, w.A.b1);
    await book(walked, "clock_timestamp()");
    expect(await read(w.FO, walked)).toMatchObject({ source: null, basis: null });
    await book(booked, "now() - interval '1 day'");
    await w.visit(booked, w.A.b1);
    expect(await read(w.FO, booked)).toMatchObject({ source: "tiktok", basis: "booking" });
  });

  it("a lead of somebody else is not written down with the answer", async () => {
    const [pid, other] = [await patient(), await patient()];
    const { leadId } = await w.as(CS, (db) => createLead(db, key(), { source: "ads", branchId: w.A.b1, patientId: other }));
    expect(await why(say(CS, pid, "ads", key(), leadId))).toMatch(/^ERR_NOT_FOUND/);
  });

  it("refuses other roles, an unknown source and another clinic's patient", async () => {
    const pid = await patient();
    for (const by of [MK, w.OWN]) expect(await why(say(by, pid, "ads"))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(read(MK, pid))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(say(w.FO, pid, "pamflet" as PatientSource))).toMatch(/^ERR_INVALID_INPUT/);
    const theirs = await w.patient(w.B, w.B.b1);
    expect(await why(say(w.FO, theirs, "ads"))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(read(w.FO, theirs))).toMatch(/^ERR_NOT_FOUND/);
  });
});

describe("Tautan booking per saluran", () => {
  it("accepts the closed list only", () => {
    for (const c of ["instagram", "tiktok", "google", "iklan"] as const) {
      expect(new URL(channelLink("https://klinik-a.klinik.test", c)).searchParams.get("sumber")).toBe(c);
      expect(sourceTag(c)).toBe(`situs-${c}`);
      expect(sourceTag(`situs-${c}`)).toBe(`situs-${c}`); // carried from step to step
      const kept = siteLinks(keepChannel(c)).booking({ page: "perawatan", treatment: "facial" });
      expect(normalizeSourceHint(new URL(kept, "https://klinik-a.klinik.test").searchParams.get("sumber"))).toBe(`situs-${c}`);
    }
    for (const x of ["fbclid123", "instagram2", "facebook", "", null]) expect(normalizeSourceHint(x)).toBe("situs");
  });
});

describe("Laporan Atribusi", () => {
  it("counts new patients per source, the not recorded ones too, in total the new patients of K10", async () => {
    const before = await counts(MK);
    const [a, b, c] = [await patient(), await patient(), await patient()];
    await say(w.FO, a, "instagram");
    await say(w.FO, b, "tiktok"); // registered, never came: not a new patient
    await w.visit(a, w.A.b1);
    await w.visit(a, w.A.b1);
    await w.visit(c, w.A.b1);
    const after = await counts(MK);
    expect([of(after, "instagram") - of(before, "instagram"), of(after, "tiktok") - of(before, "tiktok"), of(after, null) - of(before, null)]).toEqual([1, 0, 1]);
    const k10 = await w.as(w.OWN, (db) => kpi(db, { kpi: "k10", ...F, detail: false }));
    expect(after.new_patients.reduce((n, r) => n + r.patients, 0)).toBe(Number(k10.by_dim.new));
    expect(JSON.stringify(after)).not.toContain(a); // totals only
  });

  it("gives each campaign its funnel and sales; a sale counts for the latest lead before it only", async () => {
    const camp = (code: string) => w.as(MK, (db) => saveCampaign(db, key(), { name: `Kampanye ${code}`, code, channel: "instagram" })).then((x) => x.campaignId);
    const [one, two] = [await camp("src-satu"), await camp("src-dua")];
    const pid = await patient();
    await sale(pid); // before any lead: belongs to no campaign
    const lead = (campaignId: string) => w.as(CS, (db) => createLead(db, key(), { source: "instagram", branchId: w.A.b1, patientId: pid, campaignId }));
    const first = await lead(one);
    const s1 = await sale(pid);
    await w.h.admin.query(`update leads set stage = 'lost', lost_reason = 'harga', lost_at = now() where id = $1`, [first.leadId]).catch(() => undefined);
    const second = await lead(two).catch(() => null);
    const s2 = second ? await sale(pid) : 0;
    const g = await counts(w.OWN);
    const row = (id: string) => g.campaigns.find((x) => x.campaign_id === id);
    expect(row(one)).toMatchObject({ name: "Kampanye src-satu", channel: "instagram", lead: 1, sales: s1 });
    expect(second).not.toBeNull();
    expect(row(two)).toMatchObject({ lead: 1, sales: s2 });
    const k13 = await w.as(MK, (db) => kpi(db, { kpi: "k13", ...F, detail: false }));
    expect(g.campaigns.reduce((n, r) => n + r.lead, 0)).toBe(Number(k13.by_dim.lead)); // leads without a campaign have their own row
  });

  it("is for Marketing and Owner; another clinic's branch does not exist and its data never counts", async () => {
    for (const by of [w.FO, CS]) expect(await why(counts(by))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(counts(MK, { ...F, branchId: w.B.b1 }))).toMatch(/^ERR_NOT_FOUND/);
    const before = await counts(MK);
    await w.visit(await w.patient(w.B, w.B.b1), w.B.b1).catch(() => undefined);
    expect(await counts(MK)).toEqual(before);
  });
});
