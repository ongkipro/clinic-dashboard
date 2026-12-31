"use server";
// Tutup Kasir actions (UX-15; T-085): Buka Kasir (with the float) and Tutup Kasir / Hitung Ulang (the counted cash, the reason when it
// differs). Each refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated after every
// answer: n), and lets the database decide authority, the expectation and the routing (DEC-098).
import { parseWhole } from "../../../../modules/settings/spec";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { keep, str, UUID } from "../../../../lib/form";
import { BRANCH_CLOSED, CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { handOver } from "../../../../modules/accounting/cash/cash";
import { addShiftNote, finishShiftNote, readShiftNotes } from "../../../../modules/cashier/shifts/recap";
import { chooseMachines, saveSlips } from "../../../../modules/cashier/machines/machines";
import { openShift, submitShiftCount } from "../../../../modules/cashier/shifts/shifts";
import type { ActingContext } from "../../../../modules/org/identity";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../retry";
import { DRAWER_REASON, forgetDrawer, openFrom } from "../drawer";

export type ShiftState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; go?: string }; // go: a server redirect
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini di Shift Kasir.",
  ERR_NOT_FOUND: "Shift tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang halaman, lalu ulangi.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const REASON: Record<string, string> = {
  branch_closed: BRANCH_CLOSED,
  shift_open: "Kasir Anda di cabang ini sudah terbuka.",
  correction_pending: "Ada koreksi metode atau pembatalan pembayaran yang belum diputuskan. Tunggu keputusannya atau tarik pengajuannya di struk, lalu hitung uangnya.",
  shift_pending: "Hitungan sedang menunggu persetujuan.",
  shift_counted: "Uang di laci sudah dihitung. Muat ulang halaman untuk melihat hasilnya.",
  shift_closed: "Shift sudah ditutup. Pembayaran baru masuk ke shift berikutnya.",
  reason: "Tulis alasan selisih (3 sampai 500 huruf).",
  counted_cash: "Isi jumlah uang tunai di laci.",
  opening_float: "Isi modal awal (Rp0 atau lebih).",
  "branch not found": "Pilih cabang.",
  ...DRAWER_REASON,
  explain_only: "Uang shift ini sudah dibagi atau shift berikutnya sudah dibuka, jadi jumlahnya tidak berubah. Muat ulang halaman lalu tulis penjelasannya.",
  handed_over: "Uang shift ini sudah dibagi. Muat ulang halaman untuk melihatnya.",
  not_counted: "Hitung uang di laci dulu, baru dibagi.",
  second_person: "Selisihnya di atas batas. Minta manajer atau Owner menghitung sekali lagi dan membagi uangnya.",
  before_start: "Shift ini ditutup sebelum pencatatan pembagian uang dimulai, jadi uangnya tidak dibagi di sini.",
  next_counted: "Sebagian uang ini sudah ikut dihitung di shift berikutnya. Bagi uangnya di shift itu.",
  next_without: "Uang yang ditinggal tidak ada di hitungan shift berikutnya. Isi ke mana uangnya pergi. Kalau tidak tahu, minta manajer memeriksanya dulu.",
  counted_again: "Hitung semua uang di laci, lalu isi jumlahnya.",
  second_count_differs: "Hitungan Anda berbeda dengan hitungan pertama. Hitung bersama kasir, lalu coba lagi.",
  above_count: "Uang untuk bank dan kas kecil melebihi uang yang dihitung.",
  shift_note: "Tulis catatan 3 sampai 300 huruf.",
  shift_note_for: "Orang itu tidak lagi bertugas di cabang ini. Pilih yang lain.",
  "shift note not found": "Catatan tidak ditemukan. Muat ulang halaman.",
  received_by: "Pilih siapa yang menerima uangnya.",
  amounts: "Isi jumlah dalam rupiah, tanpa sen.",
  note: "Tulis catatan 3 sampai 300 huruf.",
  slip: "Isi total slip dalam rupiah bulat.", // MF-7
  slip_reason: "Total slip berbeda dengan sistem. Tulis alasannya (3 sampai 300 huruf).",
  "machine not found": "Mesin ini tidak dipakai di cabang ini. Muat ulang halaman.",
  "payment not found": "Pembayarannya sudah berubah. Muat ulang halaman.",
  "not your open shift": "Shift ini sudah ditutup. Minta manajer yang mengisi mesinnya.",
  "only the cashier or a manager of the branch notes the slips": "Hanya kasir shift ini atau manajer cabang yang mengisi total slip.",
  "only the cashier or a manager of the branch counts this shift": "Hanya kasir shift ini atau manajer cabang yang dapat menghitung.",
};
// Whole rupiah only ("12.500", "Rp 1.250.000"); "12.50" or "1,5" is refused, never read as 1250 (DEC-145 review K1).
const money = (s: string) => { const v = parseWhole(s.trim().replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; };
const next = (p: ShiftState, s: ShiftState): ShiftState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: ShiftState, s: ShiftState): ShiftState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return REASON[r] ?? REASON[r.split(" ")[0]] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  return unsure("tutup-kasir", e);
};
async function run<R>(p: ShiftState, f: FormData, fn: (db: Db, key: string, ctx: ActingContext) => Promise<R>, done: (r: R) => ShiftState | Promise<ShiftState>): Promise<ShiftState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT, values: keep(f) });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key, rc.active.context));
  } catch (e) {
    if (e instanceof CommandError && ((e as { reason?: string }).reason ?? "") in DRAWER_REASON) revalidatePath("/kasir/tutup", "layout"); // the floats as they stand now, so the refused one is no choice any more
    // An unknown outcome keeps n (the form keeps its key, a retry replays); a refusal rotates it (kasir/retry.ts).
    return { error: message(e), values: keep(f), n: nAfter(p, e) };
  }
  revalidatePath("/kasir/tutup", "layout");
  const out = await done(r);
  if (out.go) redirect(out.go);
  return next(p, out);
}

export async function openAction(p: ShiftState, f: FormData): Promise<ShiftState> {
  const branch = str(f, "branch");
  const float = money(str(f, "opening_float") || "0");
  if (branch && !UUID.test(branch)) return stay(p, { error: REASON["branch not found"], values: keep(f) });
  const drawer = str(f, "drawer"); // asked only when a colleague's float waits, or more than one (openFrom looks again); "take": a page rendered before 0677
  if (f.has("drawer") && !drawer) return stay(p, { error: "Pilih laci yang Anda pakai.", values: keep(f) });
  if (!Number.isSafeInteger(float) || float < 0 || float > 10_000_000_000) return stay(p, { error: REASON.opening_float, values: keep(f) });
  return run(p, f, async (db, key, ctx) => openShift(db, key, { branchId: branch || null, openingFloat: float, ...(await openFrom(db, ctx, key, branch, drawer)) }),
    async (r) => { await forgetDrawer(); return { ok: "Kasir dibuka.", go: `/kasir/tutup/${r.shiftId}` }; });
}
// Bagi Uang (P13): what of the counted cash goes to the bank and to petty cash, and who takes it; the rest stays as the next float.
export async function handOverAction(p: ShiftState, f: FormData): Promise<ShiftState> {
  const shift = str(f, "shift");
  const receivedBy = str(f, "received_by");
  const [toBank, toPetty] = [money(str(f, "to_bank") || "0"), money(str(f, "to_petty") || "0")];
  const again = str(f, "counted_again") ? money(str(f, "counted_again")) : null;
  if (!UUID.test(shift)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (![toBank, toPetty, again ?? 0].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000_000)) return stay(p, { error: REASON.amounts, values: keep(f) });
  if (toBank + toPetty > 0 && !UUID.test(receivedBy)) return stay(p, { error: REASON.received_by, values: keep(f) });
  return run(p, f, (db, key) => handOver(db, key, shift, { toBank, toPetty, receivedBy: toBank + toPetty > 0 ? receivedBy : null, note: str(f, "note") || null, countedAgain: again }),
    () => ({ ok: "Pembagian uang disimpan.", go: `/kasir/tutup/${shift}?dibagi=1` }));
}
// Untuk shift berikutnya (MF-3)
export async function noteAction(p: ShiftState, f: FormData): Promise<ShiftState> {
  const branch = str(f, "branch"), body = str(f, "body"), to = str(f, "for");
  if (!UUID.test(branch) || to && !UUID.test(to)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (body.length < 3 || body.length > 300) return stay(p, { error: REASON.shift_note, values: keep(f) });
  return run(p, f, (db, key) => addShiftNote(db, key, branch, { body, forStaffId: to || null }), () => ({ ok: "Catatan tersimpan. Shift berikutnya akan melihatnya." }));
}
export async function readNotesAction(p: ShiftState, f: FormData): Promise<ShiftState> {
  const branch = str(f, "branch"), ids = f.getAll("ids").map(String).filter((x) => UUID.test(x)).slice(0, 200);
  if (!UUID.test(branch) || ids.length === 0) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db) => readShiftNotes(db, branch, ids), () => ({ ok: "Ditandai sudah dibaca." }));
}
export async function doneNoteAction(p: ShiftState, f: FormData): Promise<ShiftState> {
  const id = str(f, "note");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db) => finishShiftNote(db, id), () => ({ ok: "Ditandai selesai." }));
}
export async function countAction(p: ShiftState, f: FormData): Promise<ShiftState> {
  const shift = str(f, "shift");
  const counted = money(str(f, "counted_cash"));
  const reason = str(f, "reason");
  if (!UUID.test(shift)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!Number.isSafeInteger(counted) || counted < 0 || counted > 1_000_000_000_000) return stay(p, { error: REASON.counted_cash, values: keep(f) });
  if (reason && (reason.length < 3 || reason.length > 500)) return stay(p, { error: REASON.reason, values: keep(f) });
  // The form leaves the page once the shift waits or closes (revalidation), so the answer is a server redirect with the notice.
  return run(p, f, (db, key) => submitShiftCount(db, key, shift, { countedCash: counted, reason: reason || null, first: str(f, "first") === "1" }), () => ({ ok: "Hitungan dikirim.", go: `/kasir/tutup/${shift}?dikirim=1` }));
}

// ── Cocokkan Mesin (MF-7) ── slip:<machine> and why:<machine>; an empty row is a machine whose slip is not printed yet.
export async function saveSlipsAction(p: ShiftState, f: FormData): Promise<ShiftState> {
  const shift = str(f, "shift");
  const no = (error: string) => stay(p, { error, values: keep(f) });
  if (!UUID.test(shift)) return no(COPY.ERR_NOT_FOUND);
  const rows: { machineId: string; total: number; reason: string }[] = [];
  for (const [k] of f.entries()) {
    const id = /^slip:(.+)$/.exec(k)?.[1];
    if (!id || str(f, k) === "") continue;
    const total = money(str(f, k));
    if (!UUID.test(id) || !Number.isSafeInteger(total) || total < 0 || total > 999_999_999_999) return no(REASON.slip);
    rows.push({ machineId: id, total, reason: str(f, `why:${id}`).slice(0, 300) });
  }
  if (rows.length === 0) return no("Isi total dari slip mesinnya dulu.");
  return run(p, f, (db, key) => saveSlips(db, key, shift, rows), () => ({ ok: "Total slip disimpan." }));
}
// m:<receipt>:<seq> = the machine of a payment that was taken without one
export async function nameMachinesAction(p: ShiftState, f: FormData): Promise<ShiftState> {
  const by = new Map<string, { seq: number; machine: string }[]>();
  for (const [k, v] of f.entries()) {
    const [, receipt, seq] = /^m:([^:]+):([1-6])$/.exec(k) ?? [];
    if (receipt && UUID.test(receipt) && typeof v === "string" && UUID.test(v)) by.set(receipt, [...(by.get(receipt) ?? []), { seq: Number(seq), machine: v }]);
  }
  if (by.size === 0) return stay(p, { error: "Pilih mesinnya dulu.", values: keep(f) });
  return run(p, f, async (db) => { for (const [receipt, rows] of by) await chooseMachines(db, receipt, rows); return null; }, () => ({ ok: "Mesinnya disimpan." }));
}
