"use server";
// Pendampingan actions (UX-7, PR-9, CLIN-001–003; T-051): Mulai Pendampingan (open the intake), Simpan Draf,
// Kirim ke Dokter, and Konfirmasi & Kirim ke Kasir (C-01). Each refuses a form rendered in another context first (HYG-009 B2-1), carries the form's
// idempotency key (rotated after every answer: n; BC Pembimbing keeps it after an unknown outcome or a refusal before the database
// call, below), and lets the database decide authority. A refused score,
// diagnosis or signing field comes back as a value (audited, nothing written), shown in words.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { type FactInput, openIntake, saveIntake, sendIntake, visitIntake } from "../../../modules/clinical/intake/intake";
import { confirmSelection, type SelectionItem } from "../../../modules/pharmacy/pharmacy";
import { assignGuidingBc } from "../../../modules/commission/commission";
import { known, nAfter } from "../kasir/retry";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { type Asked, INTAKE_QUESTION, intakeQuestions, isNotKnown, NO_TEXT, NOT_KNOWN, YES } from "../pemeriksaan/safety";
import { CHIP_ORDER, FACT_LABEL, FACT_ORDER, priorFact, REFUSAL } from "./labels";
import { qtyField } from "../../../modules/import/sheet";

export type IntakeState = { error?: string; ok?: string; n?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya BC cabang ini yang membuka pendampingan, dan hanya BC yang mengisi intake yang mengubahnya.",
  ERR_NOT_FOUND: "Kunjungan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Intake sudah terkirim atau kunjungan sudah selesai. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian. Keluhan wajib diisi (3–1000 huruf) sebelum dikirim.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak melayani kunjungan.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: IntakeState, s: IntakeState): IntakeState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-96 (the HYG-AUDIT-95 rule, BC Pembimbing only): a refusal before the database call keeps n, so the form keeps its key (unused,
// or the one to keep after an unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: IntakeState, s: IntakeState): IntakeState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("pendampingan: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};

async function inContext<T>(f: FormData, fn: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0], key: string) => Promise<T>, fail = message): Promise<{ value?: T; error?: string }> {
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    return { value: await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key)) };
  } catch (e) {
    return { error: fail(e) };
  }
}

export async function openAction(p: IntakeState, f: FormData): Promise<IntakeState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return next(p, { error: COPY.ERR_NOT_FOUND });
  const r = await inContext(f, (db, key) => openIntake(db, key, visit));
  if (r.error) return next(p, { error: r.error });
  redirect(`/pendampingan/${visit}`);
}

// The form's fields: complaint; per fact kind `fact_<kind>` (a new value) or `same_<kind>` (the history fact id
// confirmed unchanged), and for a safety question `ans_<kind>` (yes, no, unknown; rule 126) whose "yes" carries its text; chips `chip` (repeated); `note`. Sent as given; the database decides.
function payload(f: FormData) {
  const facts: FactInput[] = [];
  for (const kind of [...FACT_ORDER, "change" as const]) {
    const same = str(f, `same_${kind}`);
    const answer = str(f, `ans_${kind}`);
    // "Tidak" writes a fixed text (for an allergy the one value the caution readers know is not an allergy), "Tidak tahu" too.
    const value = answer === "no" && kind in NO_TEXT ? NO_TEXT[kind as Asked] : answer === "unknown" ? NOT_KNOWN : str(f, `fact_${kind}`) || (answer === "yes" ? YES : "");
    if (UUID.test(same) && !value) facts.push({ kind, same_as: same });
    else if (value) facts.push({ kind, value });
  }
  const chips = f.getAll("chip").filter((c): c is string => typeof c === "string" && CHIP_ORDER.includes(c));
  return { complaint: str(f, "complaint") || null, facts, observation: { chips: chips as never, note: str(f, "note") || null } };
}

// The questions still without an explicit answer (rule 126). "Same as last visit" answers one unless that answer was itself "Tidak tahu";
// "Ya" without its text answers only pregnancy.
async function unanswered(db: Parameters<Parameters<typeof withTenantContext>[2]>[0], visitId: string, facts: FactInput[]): Promise<string[]> {
  const page = await visitIntake(db, visitId);
  const asked = intakeQuestions({ category: page.visit.serviceCategory, sex: page.patient.sex, birthDate: page.patient.birthDate, on: page.visit.checkedInAt.toISOString(), before: page.visitsBefore.length > 0 });
  return asked.filter((kind) => {
    const x = facts.find((y) => y.kind === kind);
    if (!x) return true;
    if ("value" in x) return x.value === YES && kind !== "pregnancy";
    const h = page.history.find((y) => y.id === x.same_as);
    return !h || isNotKnown(priorFact(h).text);
  }).map((kind) => (facts.some((y) => y.kind === kind && "value" in y) ? `${FACT_LABEL[kind]}: ${INTAKE_QUESTION[kind].detail.toLowerCase()}` : INTAKE_QUESTION[kind].ask));
}

export async function saveAction(p: IntakeState, f: FormData): Promise<IntakeState> {
  const intake = str(f, "intake");
  const visit = str(f, "visit");
  if (!UUID.test(intake) || !UUID.test(visit)) return next(p, { error: COPY.ERR_NOT_FOUND });
  const send = str(f, "intent") === "send";
  // Saving and sending are two commands with their own keys (both rendered with the form; a retry replays both).
  const sendKey = str(f, "send_key");
  if (send && !UUID.test(sendKey)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const body = payload(f);
  if (send && (!body.complaint || body.complaint.length < 3)) return next(p, { error: "Isi keluhan utama pasien sebelum dikirim ke dokter." });
  const r = await inContext(f, async (db, key) => {
    const saved = await saveIntake(db, key, intake, body);
    if (!saved.ok || !send) return { saved, missing: [] };
    const missing = await unanswered(db, visit, body.facts);
    if (missing.length === 0) await sendIntake(db, sendKey, intake);
    return { saved, missing };
  });
  if (r.error) return next(p, { error: r.error });
  if (r.value && !r.value.saved.ok) return next(p, { error: REFUSAL[r.value.saved.code] ?? COPY.ERR_INVALID_INPUT });
  revalidatePath(`/pendampingan/${visit}`);
  revalidatePath("/pendampingan");
  if (r.value?.missing.length) return next(p, { error: `Draf tersimpan, tetapi belum terkirim. Jawab dulu: ${r.value.missing.join(" ")}` });
  return next(p, { ok: send ? "Terkirim ke dokter. Dokter melihat intake ini di pemeriksaan." : "Draf tersimpan." });
}

// Konfirmasi & Kirim ke Kasir (C-01, 17:121, PR-18): the plan items the patient chose (`item`, repeated) with their
// quantity (`qty_<item>`, blank = the plan's quantity) become the visit's selection (selection_confirm, once per visit);
// the BC who confirms is the guiding and closing BC. The visit then waits in Kasir ▸ Siap ditagih.
const SELECTION_REASON: Record<string, string> = {
  special_item: "Item khusus disiapkan apoteker lewat resep, bukan lewat pilihan.",
  product_without_stock_item: "Produk ini belum terhubung ke stok. Minta admin melengkapi katalog.",
  "services and products only": "Paket dibeli di Kasir, bukan lewat pilihan ini.",
  "the selection of this visit is confirmed": "Pilihan kunjungan ini sudah dikonfirmasi.",
  "the visit is closed": "Kunjungan sudah selesai.",
  item_held: "Dokter menahan salah satu tindakan yang dipilih karena kontraindikasi. Muat ulang halaman, lalu pilih yang lain.",
  needs_prescription: "Salah satu obat yang dipilih diserahkan dengan resep dokter klinik. Muat ulang halaman, lalu kirim yang lain.",
  item_refused: "Pasien menolak salah satu tindakan yang dipilih. Muat ulang halaman, lalu pilih yang lain.",
  quantity: "Jumlah diisi angka lebih dari 0 (paling banyak 1000).",
};
export async function confirmAction(p: IntakeState, f: FormData): Promise<IntakeState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return next(p, { error: COPY.ERR_NOT_FOUND });
  const chosen = [...new Set(f.getAll("item").filter((x): x is string => typeof x === "string" && UUID.test(x)))];
  if (chosen.length === 0) return next(p, { error: "Pilih minimal satu item yang dibeli pasien." });
  if (chosen.length > 50) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const items: SelectionItem[] = [];
  for (const id of chosen) {
    const q = qtyField(str(f, `qty_${id}`)); // round 4: one quantity rule ("." thousands, "," decimal)
    if (q && !/^\d{1,4}(\.\d{1,4})?$/.test(q)) return next(p, { error: SELECTION_REASON.quantity });
    items.push(q ? { planItemId: id, quantity: q } : { planItemId: id });
  }
  const r = await inContext(f, (db, key) => confirmSelection(db, key, visit, { items }), (e) =>
    (e instanceof CommandError ? SELECTION_REASON[(e as { reason?: string }).reason ?? ""] : undefined) ?? message(e));
  if (r.error) return next(p, { error: r.error });
  revalidatePath(`/pendampingan/${visit}`);
  revalidatePath("/pendampingan");
  revalidatePath("/kasir");
  return next(p, { ok: "Pilihan dikonfirmasi dan dikirim ke Kasir (Siap ditagih)." });
}

// BC Pembimbing (HYG-AUDIT-42; K17/K19 commission, guiding_bc_assign): the acting BC becomes the guiding BC of an active care plan that has
// none (applies at once). Replacing another BC opens an attribution_correction approval whose requesters are FO/cashier, manager and
// finance (0022), not the BC, so the card offers no replacement: the BC asks the manager, who replaces it from Profil Pasien (HYG-AUDIT-44).
// Keyed by the form; a known refusal rotates the key, an unknown outcome keeps it so a retry replays the stored answer (nAfter).
const GUIDING_REASON: Record<string, string> = {
  reason: "Rencana ini sudah punya BC Pembimbing lain. Muat ulang halaman.",
  plan_closed: "Rencana sudah ditutup. Muat ulang halaman.",
  not_a_bc: "Hanya BC yang dapat menjadi BC Pembimbing.",
  "care plan not found": "Rencana tidak ditemukan di cabang ini. Muat ulang halaman.",
};
export async function guidingAction(p: IntakeState, f: FormData): Promise<IntakeState> {
  const key = str(f, "key");
  const visit = str(f, "visit");
  const plan = str(f, "plan");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (!UUID.test(visit) || !UUID.test(plan)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const me = rc.active.context.staffId;
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => assignGuidingBc(db, key, plan, me));
    revalidatePath(`/pendampingan/${visit}`);
    return next(p, { ok: "Anda tercatat sebagai BC Pembimbing rencana ini." });
  } catch (e) {
    const why = e instanceof CommandError ? GUIDING_REASON[(e as { reason?: string }).reason ?? ""] : undefined;
    // A known refusal may mean the plan changed (another BC set meanwhile): re-render so the card shows the current state.
    if (known(e)) revalidatePath(`/pendampingan/${visit}`);
    return { error: why ?? message(e), ok: undefined, n: nAfter(p, e) };
  }
}
