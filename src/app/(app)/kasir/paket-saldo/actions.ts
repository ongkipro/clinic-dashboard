"use server";
// Paket & Saldo actions (UX-13; T-076, T-082, T-083): Pesan Sesi, Batal Pesan, Isi Saldo, Batalkan Paket, Isi Paket, Penerima Manfaat
// (tambah/hapus), Jadwal Pengingat. Each refuses a form rendered in another context first (HYG-009 B2-1), carries the form's
// idempotency key (rotated after every answer: n), and lets the database decide authority, unlocking by paid value and the money moves.
import { parseWhole } from "../../../../modules/settings/spec";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { attachOpeningDeposit } from "../../../../modules/cashier/deposits/deposits";
import { issueKasirInvoice, openKasirInvoice } from "../../../../modules/cashier/kasir/kasir";
import { cancelPackage, interruptedToBalance, releaseSession, PackageContentsChanged, requestSubstitution, reserveSession, setPackageContents, topUpBalance } from "../../../../modules/packages/packages";
import { contentsMark } from "../../../../modules/packages/contents";
import { cancelInstalmentSchedule, setInstalmentSchedule } from "../../../../modules/packages/schedules/schedules";
import { addBeneficiary, removeBeneficiary } from "../../../../modules/packages/sharing/sharing";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
// The kasir rule (HYG-AUDIT-89, BTN-02): an idempotency conflict is not a known answer, so the key is kept and a second post cannot
// go out under a fresh one after an unknown outcome and an edit.
import { known } from "../retry";
import { rp } from "../labels";
import { cardDetails } from "../../../../modules/cashier/kasir/tender";

export type PaketState = { error?: string; ok?: string; n?: number; receipt?: string; invoice?: string; seen?: string };
const MONEY = /^\d{1,13}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini. Minta kasir atau manajer cabang.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau sedang ditangguhkan. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Formulir ini sudah dikirim dengan isi lain. Muat ulang halaman, lalu periksa hasilnya.",
  ERR_NOT_AVAILABLE: "Metode bayar ini dimatikan di Pengaturan › Uang & Kasir.",
  ERR_SESSION_NOT_UNLOCKED: "Sesi belum bisa dipesan: pembayaran belum mencukupi nilai sesi.",
  ERR_PACKAGE_EXPIRED: "Paket sudah tidak berlaku.",
};
const REASON: Record<string, string> = {
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  session_moved: "Sesi paket ini baru saja dipesan di layar lain, jadi belum dicatat. Lihat dulu apakah sesinya sudah cukup.",
  match_details: "Isi nama, nomor HP dan jumlah DP seperti di daftar DP lama.",
  match_manager: "Nama, nomor HP atau jumlahnya tidak sama dengan data pasien. Minta manajer cabang yang memasangkan.",
  session_in_treatment: "Sesi sedang dipakai di ruang tindakan.",
  session_not_reserved: "Sesi ini tidak lagi dipesan. Muat ulang halaman.",
  package_closed: "Paket sudah ditutup.",
  package_sold: "Isi paket ini tidak dapat diubah: paket sudah terjual. Untuk isi yang berbeda, ubah dulu paketnya di Katalog.",
  package_replaced: "Paket ini sudah punya versi baru, jadi isi ini tidak disimpan. Buka lagi Isi Paket dari Templat Paket.",
  no_session: "Tidak ada sesi tersedia untuk layanan ini.",
  service_billed: "Layanan ini sudah ada di tagihan kunjungan. Batalkan atau kembalikan dulu tagihannya bila pasien ingin memakai sesi paket.",
  reason: "Tulis alasan (3 sampai 500 huruf).",
  contents: "Pilih layanan yang berbeda di tiap baris dan isi jumlah sesi 1 sampai 50.",
  method_disabled: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
  card_instalment: "Cicilan kartu hanya untuk kartu kredit di mesin EDC: 3, 6 atau 12 bulan.",
  // T-082 sharing
  sharing_disabled: "Paket ini tidak bisa dibagi ke pasien lain. Aturannya sudah ditetapkan saat paket dijual.",
  beneficiary_owner: "Pemilik paket tidak perlu didaftarkan sebagai penerima manfaat.",
  beneficiary: "Pilih pasien dan tulis alasan (3 sampai 500 huruf).",
  beneficiary_reserved: "Penerima ini masih punya sesi paket yang dipesan. Batalkan pesan sesinya dulu.",
  "patient not found": "Pasien tidak ditemukan. Cari ulang.",
  "beneficiary not found": "Penerima manfaat tidak ditemukan. Muat ulang halaman.",
  // HYG-AUDIT-114 DP awal (imported deposits)
  "opening deposit is already matched or decided": "DP ini sudah dipasangkan ke janji atau sudah diputuskan. Muat ulang halaman.",
  "the appointment already has a deposit": "Janji ini sudah punya DP. Pilih janji lain.",
  "appointment does not match opening deposit scope": "Janji ini tidak cocok: pilih janji pasien yang sama di cabang DP ini yang masih terjadwal.",
  "active catalog service version required": "Layanan pada janji ini sudah tidak aktif di Katalog. Pilih janji lain.",
  // T-083 schedules (reminders only)
  schedule: "Isi tanggal dan jumlah di setiap baris, 1 sampai 24 baris.",
  schedule_dates: "Tanggal harus berurutan dan baris pertama paling cepat hari ini.",
  schedule_above_open: "Jumlah jadwal melebihi sisa yang belum dibayar.",
  schedule_too_many_rows: "Jumlah baris melebihi batas cicilan di Pengaturan › Uang & Kasir.",
  instalments_not_allowed: "Paket ini harus dibayar penuh: tidak ada jadwal cicilan.",
  target_closed: "Paket atau piutang sudah ditutup.",
  target_paid: "Sudah lunas: tidak perlu jadwal pengingat.",
  schedule_closed: "Jadwal ini sudah tidak aktif. Muat ulang halaman.",
  "schedule not found": "Jadwal tidak ditemukan. Muat ulang halaman.",
  // HYG-AUDIT-39 W7 tindakan terhenti → saldo (BILL-14, BILL-25)
  already_moved: "Nilai tindakan ini sudah dipindah ke saldo.",
  not_movable: "Nilai tindakan ini tidak bisa dipindah. Yang bisa dipindah hanya tindakan yang dibayar penuh tanpa sesi paket dan dihentikan oleh klinik atau atas pertimbangan medis.",
  "execution not found": "Tindakan tidak ditemukan di cabang ini. Muat ulang halaman.",
  // HYG-AUDIT-22 Tukar Sesi (BILL-11)
  substitution: "Pilih layanan pengganti dan tulis alasan (3 sampai 500 huruf).",
  substitution_pending: "Sesi ini sudah punya pengajuan tukar yang menunggu dokter.",
  substitution_dearer: "Sesi ini sudah ditukar ke layanan yang lebih mahal dan tidak dapat ditukar lagi. Pakai sesi ini (bayar selisihnya bila belum) atau batalkan paket.",
  service: "Layanan pengganti harus layanan lain yang punya harga di cabang ini.",
  "session not found": "Sesi tidak ditemukan. Muat ulang halaman.",
  "substitution not found": "Selisih ini belum disetujui dokter atau sudah ditagih. Muat ulang halaman.",
  substitution_line: "Selisih ditagih untuk layanan pengganti yang disetujui, tanpa diskon.",
  package_invoice: "Selisih ditagih sendiri, atas nama pemilik paket.",
};
// Whole rupiah only ("12.500", "Rp 1.250.000"); "12.50" or "1,5" is refused, never read as 1250 (DEC-145 review K1).
const money = (s: string) => { const t = s.trim().replace(/^Rp\s*/i, ""); if (t === "") return ""; const v = parseWhole(t, true); return typeof v === "number" ? String(v) : "invalid"; };
const next = (p: PaketState, s: PaketState): PaketState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: PaketState, s: PaketState): PaketState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    const need = /^need (\d+)$/.exec(r);
    if (need) return `Perlu bayar ${rp(Number(need[1]))} lagi.`;
    if (e.code === "ERR_SESSION_NOT_UNLOCKED" && r === "substitution") return "Sesi ini tidak dapat ditukar: sudah dipakai, sedang di ruang tindakan, atau belum terbayar.";
    return REASON[r] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  return unsure("paket-saldo", e);
};
async function run<R>(p: PaketState, f: FormData, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => PaketState): Promise<PaketState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // Unknown outcome: keep n (and so the form's key) so a retry replays (HYG-AUDIT-2 review MINOR-4).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, n: p.n ?? 0 };
    return next(p, { error: message(e) });
  }
  revalidatePath("/kasir", "layout");
  return next(p, done(r));
}

export async function reserveAction(p: PaketState, f: FormData): Promise<PaketState> {
  const pkg = str(f, "package");
  const visit = str(f, "visit");
  const service = str(f, "service");
  if (!UUID.test(pkg) || !UUID.test(visit) || (service && !UUID.test(service))) return stay(p, { error: "Pilih kunjungan hari ini." });
  const seen = str(f, "reserved");
  const s = await run(p, f, (db, key) => reserveSession(db, key, pkg, visit, service || undefined, /^\d{1,3}$/.test(seen) ? Number(seen) : undefined), () => ({ ok: "Sesi dipesan untuk kunjungan ini." }));
  if (s.error === REASON.session_moved) revalidatePath("/kasir", "layout"); // the page shows the session the other screen took
  return s;
}
export async function releaseAction(p: PaketState, f: FormData): Promise<PaketState> {
  const session = str(f, "session");
  if (!UUID.test(session)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, async (db, key) => { await releaseSession(db, key, session); return null; }, () => ({ ok: "Pesan sesi dibatalkan." }));
}
export async function cancelAction(p: PaketState, f: FormData): Promise<PaketState> {
  const pkg = str(f, "package");
  const reason = str(f, "reason");
  if (!UUID.test(pkg)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason });
  return run(p, f, (db, key) => cancelPackage(db, key, pkg, reason), (r) => ({ ok: r.to_balance > 0
    ? `Paket dibatalkan. ${rp(r.to_balance)} masuk saldo pasien.` : "Paket dibatalkan. Tidak ada nilai yang masuk saldo." }));
}
export async function topUpAction(p: PaketState, f: FormData): Promise<PaketState> {
  const patient = str(f, "patient");
  const method = str(f, "method");
  const amount = money(str(f, "amount"));
  if (!UUID.test(patient) || !["cash", "edc", "transfer"].includes(method)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!MONEY.test(amount) || Number(amount) < 1) return stay(p, { error: "Isi jumlah dalam rupiah." });
  const tendered = method === "cash" ? money(str(f, "tendered")) || amount : null;
  if (tendered !== null && (!MONEY.test(tendered) || Number(tendered) < Number(amount))) return stay(p, { error: "Uang diterima kurang dari jumlah." });
  const branch = UUID.test(str(f, "branch")) ? str(f, "branch") : null;
  const details = method === "cash" ? {} : Object.fromEntries((["bank", "reference"] as const).map((k): [string, string] => [k, str(f, k)]).filter(([, v]) => v));
  Object.assign(details, cardDetails(method, str(f, "card_type"), str(f, "instalment_months")));
  if (Object.values(details).some((v) => v.length > 60)) return stay(p, { error: "Bank dan nomor referensi paling banyak 60 huruf." });
  return run(p, f, (db, key) => topUpBalance(db, key, patient, branch, { method: method as "cash" | "edc" | "transfer", amount: Number(amount),
    ...(tendered !== null ? { cashTendered: Number(tendered) } : {}), ...(Object.keys(details).length ? { details } : {}) }),
    (r) => ({ ok: r.change > 0 ? `Saldo diisi. Struk ${r.number}. Kembalian ${rp(r.change)}.` : `Saldo diisi. Struk ${r.number}.`, receipt: r.receipt_id }));
}

// DP awal (HYG-AUDIT-114): attach an imported deposit to an appointment of the patient; the database checks role, branch and match.
export async function attachOpeningDepositAction(p: PaketState, f: FormData): Promise<PaketState> {
  const deposit = str(f, "deposit");
  const appointment = str(f, "appointment");
  if (!UUID.test(deposit) || !UUID.test(appointment)) return stay(p, { error: "Pilih janji untuk DP ini." });
  // Front office names what the old list says; owner and manager post none of the three (rulebook 14, 0262).
  const amount = str(f, "match_amount").replace(/\./g, "");
  const check = f.has("match_name") ? { name: str(f, "match_name"), phone: str(f, "match_phone"), amount: Number(amount) } : undefined;
  if (check && (!check.name || !check.phone || !MONEY.test(amount))) return stay(p, { error: REASON.match_details });
  return run(p, f, (db, key) => attachOpeningDeposit(db, key, deposit, appointment, check), () => ({ ok: "DP dipasangkan ke janji ini." }));
}

// ── Penerima Manfaat (T-082, PR-93): owner, manager, FO/cashier name a family member who may reserve the package's sessions. ──
export async function addBeneficiaryAction(p: PaketState, f: FormData): Promise<PaketState> {
  const pkg = str(f, "package");
  const patient = str(f, "patient");
  const reason = str(f, "reason");
  if (!UUID.test(pkg) || !UUID.test(patient)) return stay(p, { error: REASON.beneficiary });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason });
  return run(p, f, (db, key) => addBeneficiary(db, key, pkg, patient, reason), () => ({ ok: "Penerima manfaat ditambahkan." }));
}
export async function removeBeneficiaryAction(p: PaketState, f: FormData): Promise<PaketState> {
  const beneficiary = str(f, "beneficiary");
  const reason = str(f, "reason");
  if (!UUID.test(beneficiary)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason });
  return run(p, f, async (db, key) => { await removeBeneficiary(db, key, beneficiary, reason); return null; }, () => ({ ok: "Penerima manfaat dihapus." }));
}

// ── Jadwal Pengingat (T-083, PR-96, BILL-9): reminder rows for a package or a receivable; never unlocks a session or creates a debt. ──
// Rows arrive as due:<n> (YYYY-MM-DD) and amt:<n> (rupiah, dots allowed); an empty row is skipped.
export async function scheduleAction(p: PaketState, f: FormData): Promise<PaketState> {
  const pkg = str(f, "package");
  const rcv = str(f, "receivable");
  if (pkg ? !UUID.test(pkg) || !!rcv : !UUID.test(rcv)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const rows: { dueOn: string; amount: number }[] = [];
  for (let i = 0; i < 24; i++) {
    const due = str(f, `due:${i}`);
    const amt = money(str(f, `amt:${i}`));
    if (!due && !amt) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !MONEY.test(amt) || Number(amt) < 1) return stay(p, { error: REASON.schedule });
    rows.push({ dueOn: due, amount: Number(amt) });
  }
  if (!rows.length) return stay(p, { error: REASON.schedule });
  const target = pkg ? { packageId: pkg } : { receivableId: rcv };
  const done = (): PaketState => ({ ok: "Jadwal pengingat disimpan." });
  const out = await run(p, f, (db, key) => setInstalmentSchedule(db, key, target, rows), done);
  // The receivable page lives outside the Kasir layout; refresh it too (run() revalidates /kasir).
  if (rcv && out.ok) revalidatePath("/piutang", "layout");
  return out;
}
// The form carries what the package held when the person last saw it (`seen`). If somebody else saved in between, nothing is written: the answer
// shows the present contents, the typed lines stay, and pressing once more replaces them knowingly.
export async function contentsAction(p: PaketState, f: FormData): Promise<PaketState> {
  const seen = typeof f.get("seen") === "string" ? str(f, "seen") : undefined;
  const out = await saveContents(p, f, seen);
  return out.seen !== undefined || seen === undefined ? out : { ...out, seen };
}
async function saveContents(p: PaketState, f: FormData, seen: string | undefined): Promise<PaketState> {
  const version = str(f, "version");
  if (!UUID.test(version)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const rows: { serviceItemId: string; count: number }[] = [];
  for (let i = 0; i < 20; i++) {
    if (i > 0 && !f.has(`svc:${i}`)) break; // the form numbers its lines without gaps
    const s = str(f, `svc:${i}`);
    const c = str(f, `cnt:${i}`);
    if (!UUID.test(s)) return stay(p, { error: `Pilih layanan di baris ${i + 1}, atau hapus baris itu.` });
    if (rows.some((r) => r.serviceItemId === s)) return stay(p, { error: `Baris ${i + 1}: layanan ini sudah ada di baris lain.` });
    if (!/^\d{1,2}$/.test(c) || Number(c) < 1 || Number(c) > 50) return stay(p, { error: `Baris ${i + 1}: isi jumlah sesi 1 sampai 50.` });
    rows.push({ serviceItemId: s, count: Number(c) });
  }
  let now: PackageContentsChanged | undefined;
  const out = await run(p, f, async (db, key) => {
    await setPackageContents(db, key, version, rows, seen).catch((e) => { if (e instanceof PackageContentsChanged) now = e; throw e; });
    return null;
  }, () => ({ ok: "Isi paket disimpan.", seen: contentsMark(rows.map((r) => ({ service_item_id: r.serviceItemId, count: r.count }))) }));
  const holds = (x: PackageContentsChanged["rows"]) => x.map((r) => `${r.service ?? "Layanan"} ${r.count} sesi`).join(", ") || "kosong";
  // only the change that waits for its review was filled by somebody: the package on sale still holds what the person saw
  if (now?.waiting && seen?.split("|")[0] === contentsMark(now.rows)) return { ...out, seen: now.mark, error: `Belum disimpan. Versi baru paket ini, yang masih menunggu review, sudah diisi sendiri: ${holds(now.waiting)}. Isian Anda masih ada. Tekan Simpan Isi Paket sekali lagi untuk mengganti isi kedua versi dengan isian Anda.` };
  if (now) return { ...out, seen: now.mark, error: `Belum disimpan. Orang lain baru saja mengubah isi paket ini menjadi: ${holds(now.rows)}.${now.waiting ? ` Versi barunya, yang masih menunggu review, berisi: ${holds(now.waiting)}.` : ""} Isian Anda masih ada. Tekan Simpan Isi Paket sekali lagi untuk menggantinya dengan isian Anda.` };
  // The catalogue pages say which packages are still empty (N12); they live outside the Kasir layout.
  if (out.ok) for (const x of ["/katalog", "/layanan"]) revalidatePath(x, "layout");
  return out;
}

// ── Tukar Sesi (HYG-AUDIT-22; 19 §2.7, BILL-11): FO/cashier or a manager asks to swap an available or reserved session to another service
// at this branch's price; a doctor or the facility head of the branch decides in Permintaan (package_substitution_decide). On approval a
// cheaper swap moves the difference to the patient's balance (liability first: package liability → balance, BILL-25); a dearer one is
// billed here (Tagih Selisih) and must be paid before the treatment starts. ─────────────────────────────────────────────────────────────
export async function substitutionAction(p: PaketState, f: FormData): Promise<PaketState> {
  const session = str(f, "session");
  const service = str(f, "service");
  const reason = str(f, "reason");
  if (!UUID.test(session) || !UUID.test(service)) return stay(p, { error: REASON.substitution });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.reason });
  return run(p, f, (db, key) => requestSubstitution(db, key, session, service, reason),
    () => ({ ok: "Tukar sesi diajukan. Menunggu persetujuan dokter di Permintaan." }));
}
// Tagih Selisih: one difference line (the new service, quantity 1, no discount) on its own patient tagihan; the database prices it at the
// approved difference and refuses an unapproved, cheaper or already billed substitution. Keys derive from the form's one key.
export async function substitutionBillAction(p: PaketState, f: FormData): Promise<PaketState> {
  const substitution = str(f, "substitution");
  const patient = str(f, "patient");
  const service = str(f, "service");
  const branch = str(f, "branch");
  if (!UUID.test(substitution) || !UUID.test(patient) || !UUID.test(service) || (branch && !UUID.test(branch))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, async (db, key) => {
    const { invoiceId } = await openKasirInvoice(db, key, { branchId: branch || null, patientId: patient });
    return issueKasirInvoice(db, `${key}:i`, invoiceId, [{ itemId: service, quantity: 1, substitutionId: substitution }]);
  }, (r) => ({ ok: `Tagihan selisih ${r.number} diterbitkan: ${rp(r.total)}. Bayar sebelum tindakan dimulai.`, invoice: r.invoice_id }));
}

// ── HYG-AUDIT-39 W7 ──────────────────────────────────────────────────────────────────────────────────────────────────
// Tindakan terhenti → Saldo (BILL-14, BILL-25): an interrupted treatment (medical or clinic stop) moves its paid value to the patient's
// balance once (interrupted_to_balance: owner, manager, FO/cashier at the visit's branch; the database finds the paid line and refuses a
// second move). Confirmed in the form; keyed like every money command.
export async function interruptedAction(p: PaketState, f: FormData): Promise<PaketState> {
  const execution = str(f, "execution");
  if (!UUID.test(execution)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => interruptedToBalance(db, key, execution), (r) => ({ ok: `${rp(r.amount)} masuk saldo pasien.` }));
}
// Batalkan Jadwal (PR-96): the active reminder schedule of a package or receivable ends (cancel_reason manual); reminders stop. The payments
// and the debt are untouched (a schedule is a reminder only). Owner, manager, FO/cashier, finance (instalment_schedule_cancel).
export async function cancelScheduleAction(p: PaketState, f: FormData): Promise<PaketState> {
  const schedule = str(f, "schedule");
  if (!UUID.test(schedule)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const out = await run(p, f, async (db, key) => { await cancelInstalmentSchedule(db, key, schedule); return null; }, () => ({ ok: "Jadwal pengingat dibatalkan." }));
  if (out.ok) revalidatePath("/piutang", "layout");
  return out;
}
