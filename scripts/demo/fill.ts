// The content of the demo clinics (HYG-DEMO-1): the public site with texts and pictures, catalogue texts, consent texts, clinical photos of three patients,
// a few leads and chats. It works on a finished demo: the seed calls it once near its end, and `node scripts/demo/fill.ts` brings an older demo up to date.
// Only the application's own writers write, each as the person who does it in the clinic; the owner's pool reads. Every step looks first at what is there and
// writes only what differs, so a second run adds nothing. Texts: scripts/demo/content; pictures: scripts/demo/assets (README.md there).
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import pg from "pg";
import type { Role } from "../../src/auth/policy.ts";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context.ts";
import { openAppPool } from "../../src/db/rls/pool.ts";
import { cancelApproval, decideApproval } from "../../src/modules/approvals/approvals.ts";
import { type CatalogFields, publish, type VersionRow, versionsOf } from "../../src/modules/catalog/catalog.ts";
import { addComplaintPhoto } from "../../src/modules/clinical/complaints/followed.ts";
import { openExam, saveExam } from "../../src/modules/clinical/exam/exam.ts";
import { openIntake, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake.ts";
import { setGoals } from "../../src/modules/clinical/plans/plans.ts";
import { addMedia, type PhotoAngle } from "../../src/modules/clinical/media/media.ts";
import { setBranchTarget } from "../../src/modules/commission/targets/targets.ts";
import { adoptProposal, decideEvidence, proposalOf } from "../../src/modules/compliance/compliance.ts";
import { createLead, type LeadSource, recordLeadContact } from "../../src/modules/crm/leads/leads.ts";
import { type NewTemplate, saveTemplate } from "../../src/modules/documents/documents.ts";
import { inboundText } from "../../src/modules/messaging/inbox/fixtures.ts";
import { receiveMetaWebhook, sendInboxMessage } from "../../src/modules/messaging/inbox/inbox.ts";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock.ts";
import { updateProfile } from "../../src/modules/org/branches/branches.ts";
import { resolveContext } from "../../src/modules/org/identity.ts";
import { currentText, grantConsent, publishConsentText } from "../../src/modules/patients/consents/consents.ts";
import { setPhoto } from "../../src/modules/org/photos/photos.ts";
import { approvePublicWebReview, getPublicWebReviewSource, getSiteAdminView, previewPublicSite, publishPublicSite, savePublicWebField, saveSiteSettings } from "../../src/modules/public-site/db.ts";
import { listDoctorListingConsents, recordDoctorConsent } from "../../src/modules/public-site/doctors/db.ts";
import { getSiteLook, saveSiteLook } from "../../src/modules/public-site/look.ts";
import { putSiteMedia } from "../../src/modules/public-site/media.ts";
import { walkIn } from "../../src/modules/visits/queue/queue.ts";
import branchTexts from "./content/branches.json";
import clinic from "./content/clinic.json";
import consentTexts from "./content/consent-texts.json";
import doctorTexts from "./content/doctors.json";
import serviceTexts from "./content/services.json";
import siteTexts from "./content/site.json";
import treatmentTexts from "./content/treatments.json";
import { assertStagingOnly, DemoAlreadySeededError, type DemoEnv, DemoGuardError, guardVerifiedPool, randomAdvisoryLockKey, readDbIdentity, SEED_LOCK_KEY } from "./guard.ts";
import { fillGoods, type GoodsFill, noGoods } from "./goods.ts";
import { type ClinicalFill, fillClinical } from "./clinical.ts";
import { fillMoney, type MoneyFill } from "./money.ts";
import { SITE } from "./today.ts";

export const ACCENT = "#B56576";
/** The picture of each treatment, by its public address. */
export const TREATMENT_PHOTO = (slug: string) => `site/${slug}.webp`;
const DOCTOR_PHOTO = { larasati: "dokter/larasati-kusuma.webp", maya: "dokter/maya-paramitha.webp" } as const;
const ANGLE: Record<string, PhotoAngle> = { depan: "depan", serong: "serong_45" };
const PERSON = {
  owner: ["owner.demo", "owner"], facilityHead: ["pj-klinik.demo", "facility_head"], frontOffice: ["fo.demo", "fo_cashier"], bc: ["bc.demo", "bc"], cs: ["cs.demo", "central_cs"],
  admin: ["admin-pusat.demo", "admin_pusat"], larasati: ["dokter.demo", "doctor"], maya: ["dokter-2.demo", "doctor"],
  finance: ["keuangan.demo", "finance"], therapist: ["terapis.demo", "therapist"], pharmacist: ["apoteker.demo", "pharmacist"], purchasing: ["pembelian.demo", "purchasing"], nurse: ["perawat.demo", "nurse"],
} as const satisfies Record<string, readonly [string, Role]>;
type Who = keyof typeof PERSON;
/** What the run wrote, by step; all zero when nothing was missing. */
export type FillSummary = { branches: number; services: number; consentTexts: number; treatments: number; look: number; doctors: number; published: number; photos: number; portraits: number; targets: number; templates: number; leads: number; chats: number; clinical: ClinicalFill; money: MoneyFill; goods: GoodsFill; skipped: string[] };

export const asset = (path: string) => readFileSync(new URL(`./assets/${path}`, import.meta.url));
/** Their photos of today need an open visit without an examination: fill.ts opens it, so the scenes of today leave them out (today.ts). */
export const PHOTO_PATIENTS: readonly string[] = clinic.photoPatients.map((p) => p.name);
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const key = () => randomUUID();
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").replace(/\r\n/g, "\n").trim() === (b ?? "").trim();

/** What a new version does not carry over by itself (catalog_publish): everything that is not a text. */
const commercial = (v: VersionRow): CatalogFields => ({
  name: v.name, tax_category: v.taxCategory as CatalogFields["tax_category"], tax_basis: v.taxBasis, normal_price: v.normalPrice, control_count: v.controlCount, control_validity_days: v.controlValidityDays,
  booking_dp_enabled: v.bookingDpEnabled, booking_dp_amount: v.bookingDpAmount, booking_dp_new_only: v.bookingDpNewOnly, min_dp_pct: v.minDpPct, installments_allowed: v.installmentsAllowed,
  validity_days: v.validityDays, commission_scope: v.commissionScope, delegation: v.delegation,
});

/** `owner` reads and checks, `app` writes under row-level security. The caller holds the seed's fence (seed.ts, or runFill below). */
export async function fillDemo({ owner, app, env = process.env }: { owner: pg.Pool; app: pg.Pool; env?: DemoEnv }): Promise<FillSummary> {
  const guard = await owner.connect();
  try {
    await assertStagingOnly(guard, env);
  } finally {
    guard.release();
  }
  const out: FillSummary = { branches: 0, services: 0, consentTexts: 0, treatments: 0, look: 0, doctors: 0, published: 0, photos: 0, portraits: 0, targets: 0, templates: 0, leads: 0, chats: 0, clinical: { patterns: 0, presets: 0, mainDoctors: 0, routines: 0, plans: 0, spots: 0, results: 0 }, money: { promos: 0, levels: 0, members: 0, notes: 0, questions: 0, platforms: 0, machines: 0, bundles: 0, journals: 0 }, goods: noGoods(), skipped: [] };
  const rows = async <T extends pg.QueryResultRow>(sql: string, args: unknown[]) => (await owner.query<T>(sql, args)).rows;

  const tenantId = (await rows<{ t: string }>(`select tenant_id as t from public_sites where slug = $1`, [SITE]))[0]?.t;
  if (!tenantId) throw new Error("demo content: no demo clinic in this database, run the seed first");
  const people = new Map((await rows<{ email: string; account: string; staff: string }>(
    `select a.email, a.id as account, s.id as staff from staff s join memberships m on m.tenant_id = s.tenant_id and m.id = s.membership_id join auth_user a on a.id = m.account_id
      where s.tenant_id = $1 and a.email like '%.demo@klinik-estetika.test'`, [tenantId])).map((r) => [r.email, r]));
  const person = (who: Who) => {
    const p = people.get(`${PERSON[who][0]}@klinik-estetika.test`);
    if (!p) throw new Error(`demo content: the account of ${who} is not in this demo`);
    return p;
  };
  const branches = await rows<{ id: string; code: string; name: string; address: string | null; whatsapp_number: string | null; map_url: string | null; licence_number: string | null }>(
    `select id, code, name, address, whatsapp_number, map_url, licence_number from branches where tenant_id = $1 and code in ('KMG', 'MNT')`, [tenantId]);
  const branch = { kemang: branches.find((b) => b.code === "KMG")!, menteng: branches.find((b) => b.code === "MNT")! };
  const as = async <R>(who: Who, fn: (db: pg.PoolClient) => Promise<R>, branchId?: string) =>
    withTenantContext(app, await resolveContext(app, person(who).account, { tenantId, actingRole: PERSON[who][1], activeBranchId: branchId }), fn);
  const kemang = branch.kemang.id;

  // ── Names and addresses ──
  for (const k of ["kemang", "menteng"] as const) {
    const [is, want] = [branch[k], branchTexts[k]];
    if ((Object.keys(want) as (keyof typeof want)[]).every((f) => is[f] === want[f])) continue;
    await as("owner", (db) => updateProfile(db, is.id, want));
    out.branches++;
  }

  // ── Catalogue texts ── a new version of the service, decided by the responsible doctor. A change of the owner that still waits (the seed's new price) is
  // taken back and asked for again on the new texts, otherwise the service could not be written at all.
  const items = new Map((await rows<{ id: string; code: string }>(`select id, code from catalog_items where tenant_id = $1 and kind = 'service'`, [tenantId])).map((r) => [r.code, r.id]));
  for (const [code, t] of Object.entries(serviceTexts)) {
    const itemId = items.get(code)!;
    const versions = await as("owner", (db) => versionsOf(db, [itemId]));
    const active = versions.find((v) => v.state === "active")!;
    if (same(active.indications, t.indications) && same(active.contraindications, t.contraindications) && same(active.consentTemplate, t.consent_template) && same(active.aftercareText, t.aftercare_text)) continue;
    const waiting = versions.find((v) => v.state === "pending_review");
    if (waiting && (waiting.createdBy !== person("owner").staff || !waiting.approvalId || waiting.materialsApprovalId)) {
      out.skipped.push(`${code}: a change of somebody else waits for a decision`);
      continue;
    }
    if (waiting) await as("owner", (db) => cancelApproval(db, waiting.approvalId!));
    const pub = await as("owner", (db) => publish(db, { itemId }, { ...commercial(active), ...t }, "Teks layanan dilengkapi"));
    if (pub.approvalId) await as("facilityHead", (db) => decideApproval(db, pub.approvalId!, true, "Teks sudah dibaca"), kemang);
    if (waiting) await as("owner", (db) => publish(db, { itemId }, { ...commercial(waiting), ...t, contraindications: waiting.contraindications ?? t.contraindications }, waiting.reason));
    out.services++;
  }

  // ── Consent texts of Privasi ──
  for (const purpose of ["care_notice", "clinical_photo", "marketing_wa", "publication"] as const)
    await as("owner", async (db) => {
      if (same((await currentText(db, purpose))?.body, consentTexts[purpose])) return;
      await publishConsentText(db, { purpose, body: consentTexts[purpose] });
      out.consentTexts++;
    });

  // ── The public site ── the owner signs the platform's own text and switches it on (0333, 0386), as a clinic does.
  await as("owner", async (db) => {
    if ((await getSiteAdminView(db)).counselGateOpen) return;
    const p = (await proposalOf(db, "public_site_counsel"))!;
    const fileId = await adoptProposal(db, { obligationKey: "public_site_counsel", version: p.version, name: "Rania Prameswari", position: "Direktur", accept: true });
    const itemId = (await db.query<{ item_id: string }>(`select item_id from evidence_files where id = $1`, [fileId])).rows[0].item_id;
    await decideEvidence(db, itemId, fileId, "approved");
  });
  const ref = (path: string) => `/media/public/${SITE}/${sha256(asset(path))}.webp`;
  await as("owner", async (db) => {
    const { site, services } = await getSiteAdminView(db);
    const want = { ...siteTexts.settings, accentHex: ACCENT, tariffListAllowed: true, doctorTitlesAllowed: true };
    if (Object.entries(want).some(([k, v]) => site![k as keyof typeof want] !== v)) {
      await saveSiteSettings(db, { slug: SITE, ...want });
      out.look++;
    }
    let touched = false; // a treatment's picture gets in through the logo, which follows after them; through the cover, a live cover would lose its small copy for good (0453)
    for (const t of Object.values(treatmentTexts)) {
      const itemId = items.get(t.code)!;
      const heroPhoto = ref(TREATMENT_PHOTO(t.publicSlug));
      const field = {
        publicSlug: t.publicSlug, purpose: t.purpose, performedBy: t.performedBy, downtime: t.downtime, sessions: t.sessions, intervalDays: t.intervalDays, heroAlt: t.heroAlt,
        published: true, publishPrice: t.publishPrice, priceNote: null, heroPhoto,
      };
      const is = services.find((s) => s.itemId === itemId)?.webField;
      const kept = !!is && Object.entries(field).every(([k, v]) => is[k as keyof typeof field] === v);
      if (kept && is.clinicalReviewCurrent) continue;
      if (!kept) {
        await putSiteMedia(db, "logo", asset(TREATMENT_PHOTO(t.publicSlug)));
        touched = true;
        await savePublicWebField(db, { itemId, ...field });
      }
      const src = await getPublicWebReviewSource(db, itemId);
      await approvePublicWebReview(db, itemId, { version: src.activeVersion, artifactSha256: src.artifactSha256 });
      out.treatments++;
    }
    if (touched || site!.logo !== ref("site/tanda.webp")) {
      await putSiteMedia(db, "logo", asset("site/tanda.webp"));
      out.look++;
    }
    if (site!.heroPhoto !== ref("site/cover.webp")) {
      await putSiteMedia(db, "hero", asset("site/cover.webp"));
      await putSiteMedia(db, "hero_small", asset("site/cover-kecil.webp"));
      out.look++;
    }
    const look = (await getSiteLook(db))!;
    if (look.mood !== "tenang" || look.cover !== "foto" || look.accent !== ACCENT || !look.licence) {
      await saveSiteLook(db, { ...look, mood: "tenang", cover: "foto", accent: ACCENT, licence: true });
      out.look++;
    }
  });
  // Each doctor agrees herself.
  for (const who of ["larasati", "maya"] as const)
    await as(who, async (db) => {
      const { staff: staffId } = person(who);
      const t = doctorTexts[who];
      const is = (await listDoctorListingConsents(db)).find((c) => c.staffId === staffId && c.state === "granted");
      if (is?.photoRef && Object.entries(t).every(([k, v]) => isDeepStrictEqual(is[k as keyof typeof t], v))) return;
      await recordDoctorConsent(db, key(), { staffId, ...t, photoBytes: asset(DOCTOR_PHOTO[who]), photoMediaType: "image/webp" }, is?.id ?? null);
      out.doctors++;
    }, kemang);
  await as("owner", async (db) => {
    const live = (await rows<{ snapshot: object }>(
      `select v.snapshot from public_sites s join public_site_versions v on v.tenant_id = s.tenant_id and v.version = s.published_version where s.tenant_id = $1 and s.state = 'published'`, [tenantId]))[0]?.snapshot;
    const now = (await previewPublicSite(db)).dto;
    const plain = (x: object | null | undefined) => (x ? { ...(JSON.parse(JSON.stringify(x)) as object), builtAt: null } : null);
    if (live && isDeepStrictEqual(plain(live), plain(now))) return;
    const pub = await publishPublicSite(db);
    if (!pub.ok) throw new Error(`demo content: the public site was refused (${pub.reason}: ${pub.violations.map((v) => v.field).join(", ")})`);
    out.published = pub.version;
  });

  // ── Clinical photos of three patients ── the first one taken at the first visit, the second one today. A photo needs an open visit: who has none comes in now.
  const today = (await rows<{ d: string }>(`select to_char(clock_timestamp() at time zone 'Asia/Jakarta', 'YYYY-MM-DD') as d`, []))[0].d;
  for (const p of clinic.photoPatients) {
    const found = (await rows<{ id: string; first: Date; past: number; open: string | null; agreed: boolean; shas: string[] }>(
      `select p.id, min(v.checked_in_at) as first, count(v.id) filter (where v.closed_at is not null)::int as past,
              (array_agg(v.id) filter (where v.closed_at is null and v.branch_id = $3))[1] as open,
              exists (select 1 from consents c where c.patient_id = p.id and c.purpose = 'clinical_photo' and c.withdrawn_at is null) as agreed,
              array(select m.sha256 from clinical_media m where m.patient_id = p.id) as shas
         from patients p join visits v on v.patient_id = p.id where p.tenant_id = $1 and p.full_name = $2 group by p.id`, [tenantId, p.name, kemang]))[0];
    if (!found?.past) {
      out.skipped.push(`photos of ${p.file}: the patient has no earlier visit in this demo`);
      continue;
    }
    const files = ["1", "2"].flatMap((no) => p.angles.map((angle) => ({ no, angle, file: `klinis/${p.file}-${no}-${angle}` }))).filter((f) => !found.shas.includes(sha256(asset(`${f.file}.webp`))));
    if (!files.length) continue;
    const text = p.course[Math.min(found.past, p.course.length - 1)];
    let visitId = found.open;
    if (!visitId) {
      // separate: she may have a booking later today, which stays (who is booked today follows the weekday of the seed)
      const arrived = (await as("frontOffice", (db) => walkIn(db, key(), found.id, kemang, true), kemang)).visitId;
      visitId = arrived;
      await as("bc", async (db) => {
        const { intakeId } = await openIntake(db, key(), arrived);
        if ("goal" in p && p.goal) await setGoals(db, intakeId, p.goal);
        const saved = await saveIntake(db, key(), intakeId, { complaint: text.complaint, facts: [], observation: { chips: p.chips, note: null } });
        if (!saved.ok) throw new Error(`demo content: intake refused (${saved.code})`);
        await sendIntake(db, key(), intakeId);
      }, kemang);
    }
    if (!found.agreed)
      await as("frontOffice", async (db) => {
        const consent = (await currentText(db, "clinical_photo"))!;
        const g = await grantConsent(db, key(), { patientId: found.id, purpose: "clinical_photo", textId: consent.id, channel: "in_person" });
        if (!g.ok) throw new Error(`demo content: photo consent refused (${g.code})`);
      }, kemang);
    for (const f of files) {
      await as("bc", (db) => addMedia(db, key(), {
        visitId, kind: "photo", area: "face", angle: ANGLE[f.angle], fileName: `wajah-${f.angle}.webp`, bytes: asset(`${f.file}.webp`), thumb: asset(`${f.file}-kecil.webp`),
        ...(f.no === "1" ? { takenAt: new Date(found.first.getTime() + 12 * 60_000) } : {}),
      }), kemang);
      out.photos++;
    }
    if (p.exam && !found.open)
      await as("larasati", async (db) => {
        const { examId } = await openExam(db, key(), visitId);
        await saveExam(db, key(), examId, { subjective: text.subjective, objective: text.objective, assessment: text.assessment, plan_note: text.plan_note });
      }, kemang);
  }

  // ── A photo with a complaint (every-state.ts) ── only now is there a text for the consent it needs
  for (const c of await rows<{ id: string; patient: string; branch: string }>(`select t.id, t.patient_id as patient, t.branch_id as branch from complaint_tasks t
      where t.tenant_id = $1 and t.summary like 'Kulit pipi masih kusam%' and not exists (select 1 from complaint_photos p where p.task_id = t.id)`, [tenantId])) {
    await as("frontOffice", async (db) => grantConsent(db, key(), { patientId: c.patient, purpose: "clinical_photo", textId: (await currentText(db, "clinical_photo"))!.id, channel: "in_person" }), c.branch);
    await as("nurse", (db) => addComplaintPhoto(db, key(), c.id, { bytes: asset("klinis/ilma-1-serong.webp"), area: "face" }), c.branch);
  }

  // ── The desk ──
  for (const k of ["kemang", "menteng"] as const) {
    if ((await rows(`select 1 from branch_targets where branch_id = $1 and month = $2 and state = 'active'`, [branch[k].id, today.slice(0, 7)])).length) continue;
    await as("owner", (db) => setBranchTarget(db, key(), branch[k].id, today.slice(0, 7), clinic.targets[k]));
    out.targets++;
  }
  if (!(await rows(`select 1 from document_templates where tenant_id = $1 and kind = 'receipt' and state = 'active'`, [tenantId])).length) {
    await as("admin", (db) => saveTemplate(db, key(), null, clinic.receipt as NewTemplate));
    out.templates++;
  }
  for (const [i, l] of clinic.leads.entries()) {
    const contactPhone = `+62811000071${String(20 + i)}`;
    if ((await rows(`select 1 from leads where tenant_id = $1 and contact_phone = $2`, [tenantId, contactPhone])).length) continue;
    const { leadId } = await as("cs", (db) => createLead(db, key(), { source: l.source as LeadSource, branchId: branch[l.branch as "kemang" | "menteng"].id, contactName: l.name, contactPhone }));
    if (l.stage === "contacted") {
      const nextOn = l.nextInDays === null ? undefined : new Date(Date.parse(`${today}T00:00:00Z`) + l.nextInDays * 86_400_000).toISOString().slice(0, 10);
      await as("cs", (db) => recordLeadContact(db, key(), leadId, { result: l.result as Parameters<typeof recordLeadContact>[3]["result"], nextOn, note: l.note ?? undefined }));
    }
    out.leads++;
  }
  // Chats: through the signed webhook of the mock provider, answered through its mock port. Nothing leaves this computer.
  const secret = mockMetaAppSecret();
  const number = (await rows<{ waba: string; phone: string }>(
    `select a.meta_waba_id as waba, n.phone_number_id as phone from wa_numbers n join waba_accounts a on a.id = n.waba_id where n.tenant_id = $1 and n.branch_id = $2 and n.revoked_at is null limit 1`, [tenantId, kemang]))[0];
  if (!secret || !number) out.skipped.push("chats: no mock WhatsApp number in this demo");
  else
    for (const [i, talk] of clinic.talks.entries()) {
      const from = `62811000061${String(i + 1).padStart(2, "0")}`;
      const id = async () => (await rows<{ id: string }>(`select id from conversations where tenant_id = $1 and contact_wa_id = $2`, [tenantId, from]))[0]?.id;
      if (await id()) continue;
      for (const [n, m] of talk.messages.entries()) {
        if (m.from === "patient") {
          if (n) await new Promise((r) => setTimeout(r, 1010 - (Date.now() % 1000))); // the provider tells whole seconds: the next one, or she would seem to write before our answer
          const raw = JSON.stringify(inboundText({ wabaId: number.waba, phoneNumberId: number.phone }, { id: `wamid.DEMOISI${i + 1}X${n + 1}`, from, name: talk.name, text: m.text, at: Math.floor(Date.now() / 1000) }));
          const a = await receiveMetaWebhook(app, raw, signMeta(secret, raw));
          if (a.status !== 200) throw new Error(`demo content: message refused (${a.status})`);
        } else await sendInboxMessage((fn) => as("cs", fn), key(), (await id())!, { kind: "text", body: m.text }, { port: mockInboxPort() });
      }
      out.chats++;
    }

  out.clinical = await fillClinical({ as, rows, asset, tenantId, branchId: kemang, doctorId: person("larasati").staff, items, today, skipped: out.skipped });
  out.money = await fillMoney({ as, rows, tenantId, branchId: kemang, items, today, skipped: out.skipped });
  out.goods = await fillGoods({ as, rows, tenantId, kemang, menteng: branch.menteng.id, today, skipped: out.skipped });

  // ── Photos of the staff and of the products (0636) ── assets/staf/<name without title>.webp and assets/produk/<code>.webp, set by the owner where there is none; last, because fillGoods adds products of its own
  const faces = await rows<{ kind: "staff" | "item"; id: string; file: string }>(
    `select 'staff' as kind, s.id, 'staf/' || lower(regexp_replace(regexp_replace(s.display_name, '^(dr|apt)\\. ', ''), '[^A-Za-z]+', '-', 'g')) || '.webp' as file from staff s
      where s.tenant_id = $1 and not exists (select 1 from photo_versions p where p.tenant_id = s.tenant_id and p.staff_id = s.id)
     union all select 'item', i.id, 'produk/' || lower(i.code) || '.webp' from catalog_items i
      where i.tenant_id = $1 and i.kind = 'product' and not exists (select 1 from photo_versions p where p.tenant_id = i.tenant_id and p.item_id = i.id) order by 3`, [tenantId]);
  for (const f of faces) {
    if (!existsSync(new URL(`./assets/${f.file}`, import.meta.url))) continue;
    await as("owner", (db) => setPhoto(db, f.kind, f.id, asset(f.file)));
    out.portraits++;
  }
  return out;
}

/** On a finished demo: the guards of the seed (staging in the environment and in the database, no production history, one run at a time, one database). */
export async function runFill(o: { ownerDatabaseUrl: string; appDatabaseUrl: string; env?: DemoEnv }): Promise<FillSummary> {
  const env = o.env ?? process.env;
  const owner = new pg.Pool({ connectionString: o.ownerDatabaseUrl, max: 2 });
  let app: pg.Pool | undefined;
  let fence: pg.PoolClient | undefined;
  let lost: Error | null = null;
  try {
    fence = await owner.connect();
    fence.on("error", (e) => (lost = e));
    await fence.query("begin");
    await assertStagingOnly(fence, env);
    if (!(await fence.query<{ ok: boolean }>(`select pg_try_advisory_xact_lock($1) as ok`, [SEED_LOCK_KEY])).rows[0].ok) throw new DemoAlreadySeededError("REFUSED: a demo seed is running in this database");
    await fence.query(`lock table public.platform_environment, public.residency_attestations in share mode`);
    await assertStagingOnly(fence, env); // again behind the lock
    const runProbeKey = randomAdvisoryLockKey();
    await fence.query(`select pg_advisory_xact_lock($1)`, [runProbeKey]);
    app = guardVerifiedPool(await openAppPool({ connectionString: o.appDatabaseUrl, max: 2 }, APP_GROUP_ROLE), {
      leaderIdentity: await readDbIdentity(fence), label: "appDatabaseUrl", runProbeKey,
      assertFenceAlive: () => { if (lost) throw new DemoGuardError("FENCE_LOST", "REFUSED: the fence session was lost"); },
    });
    return await fillDemo({ owner, app, env });
  } finally {
    await fence?.query("rollback").catch(() => {});
    fence?.release(lost ?? undefined);
    await app?.end().catch(() => {});
    await owner.end().catch(() => {});
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { DATABASE_URL: ownerDatabaseUrl, APP_DATABASE_URL: appDatabaseUrl, KEK_FILE } = process.env;
  if (!ownerDatabaseUrl || !appDatabaseUrl || !KEK_FILE) {
    console.error("DATABASE_URL, APP_DATABASE_URL and KEK_FILE are required");
    process.exit(1);
  }
  console.log(JSON.stringify({ event: "demo_content_filled", ...(await runFill({ ownerDatabaseUrl, appDatabaseUrl })) }));
}
