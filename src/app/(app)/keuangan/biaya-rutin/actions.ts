"use server";
// Biaya Rutin actions (0372): save a routine cost, book one month as an expense, or say that a month has no cost. Each refuses a form rendered in another context
// first (HYG-009 B2-1), carries the form's idempotency key (rotated after an answer: n) and lets the database decide authority and money.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID, wholeOf } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { UNSURE, unsure } from "../../../../lib/unsure";
import { MAX_BYTES, sniffType } from "../../../../modules/compliance/compliance";
import type { ExpenseFunding } from "../../../../modules/expenses/expenses";
import { confirmRoutine, saveRoutine, skipRoutine } from "../../../../modules/expenses/routine";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { parseWhole } from "../../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";

export type RoutineState = { error?: string; ok?: string; n?: number; fields?: Record<string, string> };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat mengubah biaya rutin di cabang ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
// the reason of the database -> its words and, where there is one, the field they belong to
const REASON: Record<string, [string, string?]> = {
  name: ["Tulis nama biaya, 3 sampai 120 huruf.", "name"],
  amount: ["Isi jumlah biaya.", "amount"],
  day: ["Isi tanggal 1 sampai 31.", "day"],
  first_month: ["Pilih bulan mulai, paling awal bulan lalu.", "first_month"],
  last_month: ["Bulan terakhir tidak boleh sebelum bulan mulai.", "last_month"],
  routine_changed: ["Biaya rutin ini baru saja diubah orang lain. Muat ulang halaman."],
  month_done: ["Bulan ini sudah diurus. Muat ulang halaman untuk melihatnya."],
  month_early: ["Bulan ini belum waktunya. Biaya dicatat mulai 7 hari sebelum jatuh tempo."],
  month: ["Bulan ini di luar masa biaya rutin. Muat ulang halaman."],
  "category not found": ["Kategori tidak ditemukan atau sudah nonaktif.", "category"],
  "supplier not found": ["Pemasok tidak ditemukan atau sudah nonaktif.", "supplier"],
  supplier_required: ["Pilih pemasok untuk biaya yang belum dibayar.", "supplier"],
  receipt_required: ["Biaya dari kas kecil wajib dilampiri bukti.", "receipt"],
  receipt: ["Bukti harus foto (JPEG/PNG) atau PDF, maksimal 5 MB.", "receipt"],
  business_date: ["Tanggal biaya tidak boleh di masa depan.", "date"],
  above_petty: ["Jumlahnya melebihi saldo kas kecil cabang ini. Catat dulu pengisian di Kas Kecil, atau pilih sumber dana lain."],
  duplicate_invoice_number: ["Nomor faktur pemasok ini sudah tercatat.", "invoice_number"],
  expense: ["Periksa jumlah dan keterangan biaya (3 sampai 200 huruf)."],
  reason: ["Tulis alasan, 3 sampai 200 huruf.", "reason"],
};
const money = (s: string) => { const v = parseWhole(s.replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; }; // "12.50" is refused, never 1250
const next = (p: RoutineState, s: RoutineState): RoutineState => ({ ...s, n: (p.n ?? 0) + 1 });
const said = ([error, field]: [string, string?]): RoutineState => ({ error, ...(field ? { fields: { [field]: error } } : {}) });
// A refusal before the database and an unknown outcome keep n, so the same key is sent again (HYG-AUDIT-95).
const stay = (p: RoutineState, why: [string, string?]): RoutineState => ({ ...said(why), n: p.n ?? 0 });
const refusal = (e: unknown): RoutineState => {
  if (e instanceof GoLiveBlockedError) return { error: "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu." };
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return said(REASON[r] ?? REASON[r.split(" ")[0]] ?? [COPY[e.code] ?? COPY.ERR_FORBIDDEN]);
  }
  return { error: unsure("biaya-rutin", e) };
};
async function run(p: RoutineState, f: FormData, ok: string, fn: (db: Db, key: string, branch: string | null) => Promise<unknown>): Promise<RoutineState> {
  const [key, branch] = [str(f, "key"), str(f, "branch")];
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  if (branch && !UUID.test(branch)) return stay(p, [COPY.ERR_INVALID_INPUT]);
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, [COPY.ERR_FORBIDDEN]);
  if (staleContext(f, rc.active.context)) return stay(p, [STALE_CONTEXT]);
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key, branch || null));
  } catch (e) {
    return { ...refusal(e), n: nAfter(p, e) };
  }
  revalidatePath("/keuangan", "layout");
  return next(p, { ok });
}

export async function saveAction(p: RoutineState, f: FormData): Promise<RoutineState> {
  const [id, category, name, first, last] = [str(f, "cost"), str(f, "category"), str(f, "name"), str(f, "first_month"), str(f, "last_month")];
  const [amount, day, version] = [money(str(f, "amount")), wholeOf(str(f, "day")), Number(str(f, "version") || NaN)];
  if (id && (!UUID.test(id) || !Number.isInteger(version))) return stay(p, [COPY.ERR_INVALID_INPUT]);
  if (!id && f.has("pick_branch") && !str(f, "branch")) return stay(p, ["Pilih cabang.", "branch"]);
  if (name.length < 3 || name.length > 120) return stay(p, REASON.name);
  if (!UUID.test(category)) return stay(p, ["Pilih kategori biaya.", "category"]);
  if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000_000) return stay(p, REASON.amount);
  if (!Number.isInteger(day) || day < 1 || day > 31) return stay(p, REASON.day);
  if (!id && !MONTH.test(first)) return stay(p, REASON.first_month);
  if (last && !MONTH.test(last)) return stay(p, REASON.last_month);
  const base = { categoryId: category, name, amount, day, lastMonth: last || null };
  return run(p, f, id ? "Biaya rutin disimpan." : "Biaya rutin ditambahkan.", (db, key, branch) => saveRoutine(db, key, branch, id ? { ...base, id, version } : { ...base, firstMonth: first }));
}
export async function confirmAction(p: RoutineState, f: FormData): Promise<RoutineState> {
  const [cost, month, date, funding, supplier, invoiceNo, description] = ["cost", "month", "date", "funding", "supplier", "invoice_number", "description"].map((k) => str(f, k));
  const amount = money(str(f, "amount"));
  const file = f.get("receipt");
  const receipt = file instanceof File && file.size > 0 ? file : null;
  // the browser empties a file input after every answer; after an unknown outcome the next step is to reload, not to send again
  const again = (s: RoutineState): RoutineState => (receipt && s.error && s.error !== UNSURE && !s.fields?.receipt ? { ...s, error: `${s.error} Pilih lagi berkas buktinya.` } : s);
  const bad = (why: [string, string?]) => again(stay(p, why));
  if (!UUID.test(cost) || !MONTH.test(month)) return bad([COPY.ERR_INVALID_INPUT]);
  if (!DAY.test(date)) return bad(["Isi tanggal biaya.", "date"]);
  if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000_000) return bad(REASON.amount);
  if (!["petty_cash", "bank", "unpaid"].includes(funding)) return bad(["Pilih sumber dana."]);
  if (description.length < 3 || description.length > 200) return bad(["Tulis keterangan, 3 sampai 200 huruf.", "description"]);
  if (funding === "unpaid" && !UUID.test(supplier)) return bad(REASON.supplier_required);
  if (invoiceNo.length > 60) return bad(["Nomor faktur maksimal 60 karakter.", "invoice_number"]);
  if (receipt && receipt.size > MAX_BYTES) return bad(REASON.receipt);
  if (!receipt && funding === "petty_cash") return bad(REASON.receipt_required);
  const bytes = receipt && { fileName: receipt.name, content: Buffer.from(await receipt.arrayBuffer()) };
  // a file that is no photo and no PDF is refused here, not in the module: there it reads as a known answer and draws a new key (HYG-AUDIT-96)
  if (bytes && !sniffType(bytes.content)) return bad(REASON.receipt);
  const s = again(await run(p, f, "Biaya dicatat.", (db, key, branch) => confirmRoutine(db, key, branch, cost, month, {
    businessDate: date, amount, funding: funding as ExpenseFunding, description, receipt: bytes,
    supplierId: funding === "unpaid" ? supplier : null, supplierInvoiceNumber: funding === "unpaid" && invoiceNo ? invoiceNo : null,
  })));
  // the category is the one of the cost, so this form has no field for it: say where it is changed
  return s.fields?.category ? { ...s, error: "Kategori biaya ini sudah nonaktif. Pilih kategori lain lewat Ubah di daftar Semua biaya rutin, lalu catat lagi.", fields: undefined } : s;
}
export async function skipAction(p: RoutineState, f: FormData): Promise<RoutineState> {
  const [cost, month, reason] = [str(f, "cost"), str(f, "month"), str(f, "reason")];
  if (!UUID.test(cost) || !MONTH.test(month)) return stay(p, [COPY.ERR_INVALID_INPUT]);
  if (reason.length < 3 || reason.length > 200) return stay(p, REASON.reason);
  return run(p, f, "Bulan ini ditandai tanpa biaya.", (db, key, branch) => skipRoutine(db, key, branch, cost, month, reason));
}
