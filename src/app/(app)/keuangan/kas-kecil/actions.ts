"use server";
// Kas Kecil actions (P13): fill, deposit or return, change for the drawer, take back, count. Each refuses a form of another context, carries the form's
// key (a new one per answer: n) and leaves role, branch, balance and approval to the database. Typed values come back with a refusal.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { countPettyCash, MOVE_KINDS, type MoveKind, recordMove, reverseMove } from "../../../../modules/accounting/cash/cash";
import { MAX_BYTES } from "../../../../modules/compliance/compliance";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { parseWhole } from "../../../../modules/settings/spec";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { nAfter } from "../../kasir/retry";

export type KasState = { error?: string; ok?: string; n?: number; values?: Record<string, string>; fields?: Record<string, string> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah diubah orang lain. Muat ulang lalu coba lagi.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mencatat kas.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};
// the refusal and, when one field is wrong, its name
const REASON: Record<string, [text: string, field?: string]> = {
  "branch not found": ["Pilih cabang.", "branch"],
  amount: ["Isi jumlah dalam rupiah penuh, lebih dari Rp0.", "amount"],
  date: ["Tanggal tidak boleh di masa depan atau sebelum 24 Desember 2026.", "date"],
  reference: ["Isi nomor bukti dari bank (3 sampai 80 karakter).", "reference"],
  note: ["Tulis catatan 3 sampai 300 karakter.", "note"],
  receipt: ["Lampirkan slip bank: foto (JPEG/PNG) atau PDF, maksimal 5 MB.", "receipt"],
  above_transit: ["Jumlahnya melebihi uang yang menunggu disetor di cabang ini.", "amount"],
  above_petty: ["Jumlahnya melebihi saldo kas kecil. Catat dulu pengisian yang belum dicatat, atau hitung kas kecilnya.", "amount"],
  drawer_of: ["Pilih laci siapa yang diisi.", "drawer_of"],
  counted: ["Isi jumlah uang yang dihitung.", "counted"],
  reason: ["Hitungan berbeda dengan saldo. Tulis alasannya (3 sampai 500 karakter).", "reason"],
  count_pending: ["Hitungan sebelumnya masih menunggu persetujuan."],
  started: ["Saldo awal cabang ini sudah diisi. Muat ulang halaman."],
  not_started: ["Isi saldo awal kas kecil cabang ini dulu. Muat ulang halaman."],
  reversed: ["Catatan ini sudah dibatalkan."],
  drawer_counted: ["Laci itu sudah dihitung setelah uang ini masuk, jadi catatannya tidak bisa dibatalkan. Selisihnya diputuskan di shift itu."],
  of_a_shift: ["Pembagian uang shift tidak dibatalkan di sini. Pindahkan uangnya dengan catatan baru."],
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const money = (s: string) => { const v = parseWhole(s.trim().replace(/^Rp\s*/i, ""), true); return typeof v === "number" ? v : NaN; };
const next = (p: KasState, s: KasState): KasState => ({ ...s, n: (p.n ?? 0) + 1 });
const stay = (p: KasState, s: KasState): KasState => ({ ...s, n: p.n ?? 0 }); // refused before the database: the key is unused, so it is kept
const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
const refusal = (p: KasState, f: FormData, reason: string) => {
  const [error, field] = REASON[reason];
  return stay(p, { error, fields: field ? { [field]: error } : undefined, values: keep(f) });
};
function answer(e: unknown): Pick<KasState, "error" | "fields"> {
  if (e instanceof GoLiveBlockedError) return { error: "Klinik belum boleh menerima data sungguhan (persyaratan go-live belum lengkap)." };
  if (e instanceof CommandError) {
    const [error, field] = REASON[(e as { reason?: string }).reason ?? ""] ?? [COPY[e.code] ?? COPY.ERR_FORBIDDEN];
    return { error, fields: field ? { [field]: error } : undefined };
  }
  console.error("kas-kecil: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return { error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya." };
}
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run<R>(p: KasState, f: FormData, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => string): Promise<KasState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN, values: keep(f) });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT, values: keep(f) });
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    return { ...answer(e), values: keep(f), n: nAfter(p, e) }; // an unknown outcome keeps the key, a refusal draws a new one (kasir/retry.ts)
  }
  revalidatePath("/keuangan/kas-kecil");
  return next(p, { ok: done(r) });
}
const DONE: Record<MoveKind, string> = {
  fill: "Kas kecil diisi.", fill_transit: "Kas kecil diisi.", drawer: "Uang untuk laci kasir dicatat.", deposit: "Setoran ke bank dicatat.", return: "Pengembalian ke bank dicatat.",
};

export async function moveAction(p: KasState, f: FormData): Promise<KasState> {
  const branch = str(f, "branch");
  const kind = str(f, "kind") as MoveKind;
  const amount = money(str(f, "amount"));
  const date = str(f, "date");
  const reference = str(f, "reference");
  const file = f.get("receipt");
  const has = file instanceof File && file.size > 0;
  if (branch && !UUID.test(branch)) return refusal(p, f, "branch not found");
  if (!MOVE_KINDS.includes(kind)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 100_000_000_000) return refusal(p, f, "amount");
  if (!DAY.test(date)) return refusal(p, f, "date");
  const drawerOf = str(f, "drawer_of");
  if (kind === "drawer" && !UUID.test(drawerOf)) return refusal(p, f, "drawer_of");
  const bank = kind === "deposit" || kind === "return";
  if (reference ? reference.length < 3 || reference.length > 80 : bank) return refusal(p, f, "reference");
  if (has ? (file as File).size > MAX_BYTES : bank) return refusal(p, f, "receipt");
  const receipt = has ? { fileName: (file as File).name, content: Buffer.from(await (file as File).arrayBuffer()) } : null;
  return run(p, f, (db, key) => recordMove(db, key, branch || null, { kind, amount, date, reference: reference || null, note: str(f, "note") || null, receipt, drawerOf: kind === "drawer" ? drawerOf : null }), () => DONE[kind]);
}
export async function reverseAction(p: KasState, f: FormData): Promise<KasState> {
  const move = str(f, "move");
  const reason = str(f, "note");
  if (!UUID.test(move)) return stay(p, { error: COPY.ERR_INVALID_INPUT, values: keep(f) });
  if (reason.length < 3 || reason.length > 300) return stay(p, { error: "Tulis alasan 3 sampai 300 karakter.", fields: { note: "Tulis alasan 3 sampai 300 karakter." }, values: keep(f) });
  return run(p, f, (db, key) => reverseMove(db, key, move, reason), () => "Catatan dibatalkan dengan catatan balik.");
}
export async function countAction(p: KasState, f: FormData): Promise<KasState> {
  const branch = str(f, "branch");
  const counted = money(str(f, "counted"));
  const reason = str(f, "reason");
  if (branch && !UUID.test(branch)) return refusal(p, f, "branch not found");
  if (!Number.isSafeInteger(counted) || counted < 0 || counted > 100_000_000_000) return refusal(p, f, "counted");
  if (reason && (reason.length < 3 || reason.length > 500)) return refusal(p, f, "reason");
  const start = str(f, "start") === "1";
  return run(p, f, (db, key) => countPettyCash(db, key, branch || null, { counted, reason: start ? null : reason || null, start }), (r) =>
    r.state === "start" ? "Saldo awal kas kecil disimpan." : r.state === "matched" ? "Hitungan cocok dengan saldo." : "Hitungan disimpan. Selisihnya menunggu persetujuan orang lain.");
}
