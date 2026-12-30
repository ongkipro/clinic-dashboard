"use server";
// Setujui / Tolak from the Persetujuan detail (UX-26). Runs in the request's active
// context; approval_decide (T-011) refuses the requester, other roles, other tenants and
// already decided approvals.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { decideApproval } from "../../../modules/approvals/approvals";
import { inboxDetail, listInbox, nextInQueue, SETTING_DRAFT_TYPES } from "../../../modules/approvals/inbox";
import { decideDraft } from "../../../modules/settings/settings";
import { type CountCause, isCountCause, nameCountCauses } from "../../../modules/inventory/counts/counts";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { CANCEL_BLOCKED } from "../kasir/struk/correction";

export type DecideState = { error?: string; ok?: string; reason?: string; causes?: Record<string, string> }; // causes: what was picked, by field name

const MESSAGES: Record<string, string> = {
  ERR_APPROVER_IS_REQUESTER: "Anda pengaju, jadi tidak dapat menyetujui.",
  ERR_FORBIDDEN: "Anda tidak punya akses untuk keputusan ini.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Permintaan tidak ditemukan.",
  ERR_VERSION_CONFLICT: "Permintaan ini sudah diputuskan. Muat ulang untuk melihat hasilnya.",
  ERR_STOCK_INSUFFICIENT: "Stok sudah berubah sejak diajukan (misalnya isi vial). Tolak permintaan ini, lalu ajukan ulang bila perlu.",
};
// The reason behind a refusal, where the code alone would say something else.
const REASONS: Record<string, string> = {
  "a counter does not decide the count": "Anda ikut menghitung stok ini, jadi tidak dapat memutuskan. Owner atau Manajer lain di cabang ini yang memutuskan.",
  // 0587: why a counted batch differs
  count_reason: "Pilih sebab selisihnya dulu.",
  alone_reason: "Anda memutuskan pengajuan Anda sendiri, jadi tulis alasannya, paling sedikit 10 huruf.",
  // 0247, 0251: a transfer that came short
  transfer_involved: "Anda yang mengirim atau menerima transfer ini, jadi orang lain yang memutuskan kerugiannya.",
  "the owner approves this loss": "Kerugian transfer ini hanya dapat disetujui Owner.",
  found_source_held: "Batch ini sedang ditahan di cabang pengirim, jadi tidak boleh masuk stok cabang tujuan. Tolak permintaan ini, lalu minta Manajer cabang pengirim memutuskannya lagi.",
  recalled: "Batch ini sudah ditarik di cabang tujuan, jadi tidak dapat masuk stok di sana. Tolak permintaan ini, lalu minta Manajer cabang pengirim memutuskannya lagi.",
  // 0255: the performer in the medical record changed again after the request
  record_differs: "Rekam medis sekarang menyebut pelaksana lain. Tolak permintaan ini, lalu minta pengajuan baru bila masih perlu.",
  "stock moved since the count started": "Stok sudah bergerak sejak hitungan dimulai, jadi hasil hitung tidak bisa dipakai. Tolak permintaan ini, lalu minta hitungan baru.",
  // 0356: a payment method
  correction_shift_not_open: "Shift kasirnya sudah dihitung, jadi metode tidak bisa dikoreksi lagi. Tolak permintaan ini.",
  correction_refunded: "Pembayaran ini sudah direfund atau sedang diajukan refund, jadi metodenya tidak bisa dikoreksi. Tolak permintaan ini.",
  correction_settled: "Pembayaran ini sudah masuk setoran yang dicatat Keuangan, jadi metodenya tidak bisa dikoreksi. Tolak permintaan ini.",
  correction_drawer_short: "Uang di laci menurut sistem lebih kecil dari pembayaran ini. Tolak permintaan ini, lalu minta kasir memeriksa pengeluaran tunainya.",
  correction_method: "Metode pembayaran ini sudah dikoreksi. Tolak permintaan ini.",
  correction_method_disabled: "Metode yang diminta sudah dimatikan di Pengaturan. Tolak permintaan ini.",
  correction_promo_method: "Tagihan ini memakai kode promo yang minta cara bayar tertentu. Tolak permintaan ini.",
  // 0634: one refund of a service or product at a time
  refund_first: "Refund lain untuk layanan atau produk ini sudah disetujui dan belum selesai. Bayar atau tarik yang itu dulu di Piutang & Refund, lalu putuskan yang ini.",
  refund_bill_open: "Tagihan lain untuk layanan atau produk ini belum lunas. Minta kasir menerima pembayarannya atau membatalkan tagihan itu dulu, lalu putuskan lagi.",
  refund_under_way: "Tindakannya sedang berjalan dan memakai uang ini. Putuskan setelah tindakannya selesai atau dihentikan.",
  refund_other_line: "Sesi di baris ini sudah diberikan sejak refund ini diajukan. Tolak permintaan ini, lalu minta pengajuan baru di baris lain layanan yang sama, yang sesinya belum diberikan.",
  refund_given_since: "Sesi paketnya sudah diberikan sejak refund ini diajukan. Tolak permintaan ini, lalu minta pengajuan baru bila masih perlu.",
  // 0256: the facts changed while the request waited
  already_billed: "Produk ini sudah ditagih sejak diajukan, jadi harga modalnya tercatat bersama tagihannya. Tolak permintaan ini.",
  "expectation received": "Nota kredit pemasok sudah datang sejak diajukan, jadi tagihannya tidak perlu dihapus. Tolak permintaan ini.",
  // 0490: Batalkan Pembayaran blocked while the request waited
  ...Object.fromEntries(Object.entries(CANCEL_BLOCKED).map(([k, v]) => [`cancel_${k}`, `${v} Tolak permintaan ini.`])),
  cancel_correction_pending: "Koreksi metode struk ini belum diputuskan. Putuskan atau tarik koreksi metodenya dulu, atau tolak permintaan ini.",
  // 0490 / 0259 / 0197 / 0273 / 0403 / 0254: money approval blocked by changed state or Owner-only authority
  invoice_paid: "Tagihan ini sudah dibayar, punya piutang, atau barangnya sudah diserahkan sejak diajukan. Tolak permintaan ini.",
  line_changed: "Baris tagihan ini sudah dibayar atau berubah sejak diskon diajukan. Tolak permintaan ini.",
  shift_not_waiting: "Shift kasir ini sudah berubah statusnya atau punya hitungan baru. Muat ulang halaman.",
  "only the owner may decide this void": "Pembatalan tagihan ini sekarang hanya dapat diputuskan Owner (misalnya karena sudah lewat hari).",
  "only the owner may decide this discount": "Diskon ini hanya dapat diputuskan Owner.",
  "only the owner may decide this refund": "Refund ini sekarang hanya dapat diputuskan Owner (misalnya karena tindakannya sudah selesai atau melebihi batas manajer).",
  "only the owner may decide this variance": "Selisih kas ini melebihi batas manajer, jadi hanya dapat diputuskan Owner.",
  "only the owner decides a merge shortage": "Selisih penggabungan pasien ini hanya dapat diputuskan Owner.",
};
const FALLBACK = "Keputusan belum tersimpan. Coba lagi.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isStockCount = async (db: Db, id: string) => (await db.query(`select 1 from approvals where id = $1 and subject_kind = 'stock_count'`, [id])).rowCount === 1;

export async function decideAction(_p: DecideState, f: FormData): Promise<DecideState> {
  const id = f.get("id");
  const decision = f.get("decision");
  const reason = typeof f.get("reason") === "string" ? (f.get("reason") as string).trim() : "";
  if (typeof id !== "string" || !UUID.test(id) || (decision !== "approve" && decision !== "reject")) return { error: MESSAGES.ERR_NOT_FOUND };
  if (decision === "reject" && reason.length < 3) return { error: "Tulis alasan penolakan.", reason };
  if (decision === "approve" && f.get("alone") === "1" && reason.length < 10) return { error: REASONS.alone_reason, reason };
  // AU-goods-14: a stock count is approved together with the cause of its differences
  const causes = Object.fromEntries([...f.entries()].filter((e): e is [string, string] => /^cause(:|$)/.test(e[0]) && typeof e[1] === "string" && isCountCause(e[1])));
  if (reason.length > 500) return { error: "Alasan paling banyak 500 karakter.", reason };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN, reason };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, reason };
  let seen = false;
  try {
    await withTenantContext(await appPool(), rc.active.context, async (db) => {
      // A settings draft is decided through the settings module (the draft applies with
      // the decision); every other type through the approvals engine.
      const type = (await db.query<{ type: string }>(`select type from approvals where id = $1`, [id])).rows[0]?.type;
      seen = !!type;
      if (type === "stock_adjustment" && decision === "approve") {
        const { cause, ...lines } = causes as Record<string, CountCause>;
        if (await isStockCount(db, id)) await nameCountCauses(db, id, cause ?? null, Object.fromEntries(Object.entries(lines).map(([k, v]) => [k.slice("cause:".length), v])));
      }
      const decideFn = type && SETTING_DRAFT_TYPES.has(type) ? decideDraft : decideApproval;
      await decideFn(db, id, decision === "approve", reason || undefined);
    });
  } catch (e) {
    if (e instanceof CommandError) {
      if (!MESSAGES[e.code]) console.error("persetujuan: unmapped decision error", { code: e.code });
      // the request is there, so what a second approver no longer finds is its waiting draft: somebody decided it first
      const code = e.code === "ERR_NOT_FOUND" && seen ? "ERR_VERSION_CONFLICT" : e.code;
      return { error: REASONS[(e as { reason?: string }).reason ?? ""] ?? MESSAGES[code] ?? FALLBACK, reason, causes };
    }
    // Anything else (database or connection): the outcome is unknown; the detail page
    // shows the real state after a reload.
    return { error: unsure("persetujuan decision", e, "Keputusan belum pasti tersimpan. Muat ulang untuk melihat keadaannya."), reason, causes };
  }
  // FLOW-01: go on with the next waiting request; with none left the decided request stays open and shows the result. The decision is
  // stored: a failure to read the queue is not a failure of the decision.
  const next = await withTenantContext(await appPool(), rc.active.context, async (db) => {
    const { staffId, actingRole: role } = rc.active.context;
    const d = await inboxDetail(db, { staffId, role }, id);
    return d && nextInQueue((await listInbox(db, role)).rows, d);
  }).catch(() => null);
  revalidatePath("/persetujuan");
  revalidatePath(`/persetujuan/${id}`);
  if (next) redirect(`/persetujuan/${next}?selesai=${id}`);
  return { ok: decision === "approve" ? "Disetujui." : "Ditolak." };
}
