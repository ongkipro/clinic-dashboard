"use server";
// Biaya Operasional & Kas Kecil actions (UX-22 ▸ Biaya; T-084): Catat Biaya (with the receipt file), Batalkan Biaya, Simpan Kategori.
// Each refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated after every
// answer: n) and lets the database decide authority and money (DEC-097).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { MAX_BYTES } from "../../../../modules/compliance/compliance";
import { type ExpenseFunding, recordExpense, reverseExpense, saveExpenseCategory } from "../../../../modules/expenses/expenses";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { parseWhole } from "../../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";

// go: a server redirect; fields: the refused input's name -> its message (FormNotice and Field; the same refusal, located)
export type BiayaState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; fields?: Record<string, string>; go?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FUNDINGS = ["petty_cash", "bank", "unpaid"]; // 0273: no new expense from the drawer
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mencatat biaya.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, string> = {
  receipt_required: "Biaya dari kas kecil wajib dilampiri bukti.",
  receipt: "Bukti harus foto (JPEG/PNG) atau PDF, maksimal 5 MB.",
  supplier_required: "Pilih pemasok untuk biaya yang belum dibayar.",
  business_date: "Tanggal biaya tidak boleh di masa depan.",
  category: "Pilih kategori biaya.",
  expense: "Periksa jumlah dan keterangan biaya (3–200 karakter).",
  above_petty: "Jumlahnya melebihi saldo kas kecil cabang ini. Catat dulu pengisian di Kas Kecil, atau pilih sumber dana lain.",
  reason: "Tulis alasan (3–300 karakter).",
  category_name_taken: "Nama kategori sudah dipakai.",
  duplicate_invoice_number: "Nomor faktur pemasok ini sudah tercatat.",
  expense_paid: "Utang biaya ini sudah dibayar sebagian atau lunas, jadi biaya tidak dapat dibatalkan.",
  expense_reversed: "Biaya ini sudah dibatalkan.",
  "category not found": "Kategori tidak ditemukan atau sudah nonaktif.",
  "supplier not found": "Pemasok tidak ditemukan atau sudah nonaktif.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const money = (s: string) => { const v = parseWhole(s.replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; }; // "12.50" is refused, never 1250
// The browser empties a file input after every answer, so a refusal asks for the receipt again (an unknown outcome, n kept, says to reload).
const AGAIN = "Pilih lagi file buktinya.";
const next = (p: BiayaState, s: BiayaState): BiayaState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: BiayaState, s: BiayaState): BiayaState => ({ ...s, n: p.n ?? 0 });
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return REASON[r] ?? REASON[r.split(" ")[0]] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  console.error("biaya: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run<R>(p: BiayaState, f: FormData, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => BiayaState): Promise<BiayaState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // An unknown outcome keeps n (the form keeps its key, a retry replays); a refusal rotates it (kasir/retry.ts).
    return { error: message(e), values: keep(f), n: nAfter(p, e) };
  }
  revalidatePath("/keuangan/biaya", "layout");
  const out = done(r);
  if (out.go) redirect(out.go);
  return next(p, out);
}

export async function recordAction(p: BiayaState, f: FormData): Promise<BiayaState> {
  const branch = str(f, "branch");
  const category = str(f, "category");
  const date = str(f, "date");
  const amount = money(str(f, "amount"));
  const funding = str(f, "funding");
  const supplier = str(f, "supplier");
  const invoiceNo = str(f, "invoice_number");
  const description = str(f, "description");
  const file = f.get("receipt");
  const hasFile = file instanceof File && file.size > 0;
  const bad = (error: string, field: string) => stay(p, { error: hasFile && field !== "receipt" ? `${error} ${AGAIN}` : error, fields: { [field]: error }, values: keep(f) });
  if (branch && !UUID.test(branch)) return bad("Pilih cabang.", "branch");
  if (!UUID.test(category)) return bad(REASON.category, "category");
  if (!DAY.test(date)) return bad("Isi tanggal biaya.", "date");
  if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000_000) return bad("Isi jumlah biaya.", "amount");
  if (!FUNDINGS.includes(funding)) return bad("Pilih sumber dana.", "funding");
  if (description.length < 3 || description.length > 200) return bad("Tulis keterangan (3–200 karakter).", "description");
  if (funding === "unpaid" && !UUID.test(supplier)) return bad(REASON.supplier_required, "supplier");
  if (invoiceNo.length > 60) return bad("Nomor faktur maksimal 60 karakter.", "invoice_number");
  if (hasFile && (file as File).size > MAX_BYTES) return bad("Berkas lebih dari 5 MB.", "receipt");
  if (!hasFile && funding === "petty_cash") return bad(REASON.receipt_required, "receipt");
  const receipt = hasFile ? { fileName: (file as File).name, content: Buffer.from(await (file as File).arrayBuffer()) } : null;
  const r = await run(p, f, (db, key) => recordExpense(db, key, branch || null, {
    categoryId: category, businessDate: date, amount, funding: funding as ExpenseFunding, description,
    supplierId: funding === "unpaid" ? supplier : null, supplierInvoiceNumber: funding === "unpaid" && invoiceNo ? invoiceNo : null, receipt,
  }), (r) => ({ ok: "Biaya dicatat.", go: `/keuangan/biaya/${r.expenseId}?tanggal=${date}&baru=1` }));
  return r.error && hasFile && r.n !== (p.n ?? 0) ? { ...r, error: `${r.error} ${AGAIN}` } : r;
}
export async function reverseAction(p: BiayaState, f: FormData): Promise<BiayaState> {
  const expense = str(f, "expense");
  const reason = str(f, "reason");
  if (!UUID.test(expense)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: REASON.reason, values: keep(f) });
  return run(p, f, (db, key) => reverseExpense(db, key, expense, reason), () => ({ ok: "Biaya dibatalkan. Utangnya ikut dibatalkan bila ada." }));
}
export async function saveCategoryAction(p: BiayaState, f: FormData): Promise<BiayaState> {
  const id = str(f, "category");
  const name = str(f, "name");
  const active = str(f, "active");
  const typed = { name, active }; // not keep(f): the unticked box posts 0 after the tick's 1, so its last value is always 0
  if (id && !UUID.test(id)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (name.length < 2 || name.length > 60) return stay(p, { error: "Tulis nama kategori (2–60 karakter).", values: typed });
  const r = await run(p, f, (db, key) => saveExpenseCategory(db, key, id || null, { name, active: active === "" ? undefined : active === "1" }),
    () => ({ ok: id ? "Kategori disimpan." : "Kategori ditambahkan." }));
  return r.values ? { ...r, values: typed } : r;
}
