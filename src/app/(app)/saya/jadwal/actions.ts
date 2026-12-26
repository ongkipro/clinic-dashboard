"use server";
// Ajukan Cuti atau Izin (Jadwal Saya; 0384): the signed-in person asks for one branch or for every branch where they work, and may take an open request back. The
// database decides; the same days asked twice are refused, so a second press or a retry after a lost answer makes no second request.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { CLINIC_CLOSED } from "../../../../lib/refusal-text";
import { str, UUID } from "../../../../lib/form";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { LEAVE_KINDS, type LeaveKind, myWorkBranches, sendLeaveRequest, withdrawLeaveRequest } from "../../../../modules/scheduling/rosters/rosters";
import { isDate } from "../../jadwal/janji-text";

export type AjukanState = { error?: string; ok?: string; values?: Record<string, string>; n?: number };

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda sedang tidak aktif. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_NOT_FOUND: "Pengajuan tidak ditemukan. Muat ulang halaman.",
  not_your_branch: "Anda tidak bekerja di cabang itu. Muat ulang halaman.",
  kind: "Pilih jenisnya.",
  dates: "Tanggal selesai harus sama atau setelah tanggal mulai, paling lama satu tahun.",
  leave_past: "Tanggal mulai tidak boleh sebelum hari ini. Untuk hari yang sudah lewat, hubungi manajer cabang.",
  note: "Catatan 3 sampai 300 huruf, atau kosongkan.",
  leave_overlap: "Anda sudah tercatat tidak masuk pada hari itu.",
  leave_request_open: "Anda sudah mengajukan untuk hari itu dan belum dijawab. Lihat daftar di atas.",
  leave_request_answered: "Pengajuan ini sudah dijawab. Muat ulang halaman untuk melihat hasilnya.",
};

async function run(prev: AjukanState, f: FormData, work: (db: Parameters<Parameters<typeof withTenantContext>[2]>[0]) => Promise<string>): Promise<AjukanState> {
  const answer = (s: AjukanState): AjukanState => ({ ...s, n: (prev.n ?? 0) + 1 });
  const values = Object.fromEntries(["branch", "kind", "from", "to", "note"].map((k) => [k, str(f, k)]));
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return answer({ error: COPY.ERR_FORBIDDEN, values });
  if (staleContext(f, rc.active.context)) return answer({ error: STALE_CONTEXT, values });
  let ok: string;
  try {
    ok = await withTenantContext(await appPool(), rc.active.context, work);
  } catch (e) {
    if (e instanceof CommandError) return answer({ error: COPY[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? "Belum terkirim. Coba lagi.", values });
    return answer({ error: unsure("jadwal saya leave request", e, "Belum pasti terkirim. Muat ulang halaman dan lihat daftar pengajuan sebelum mengulang."), values });
  }
  revalidatePath("/saya/jadwal");
  return answer({ ok });
}

export async function sendLeaveAction(prev: AjukanState, f: FormData): Promise<AjukanState> {
  const branch = str(f, "branch"), kind = str(f, "kind"), from = str(f, "from"), note = str(f, "note");
  const to = str(f, "to") || from;
  const refuse = (error: string): AjukanState => ({ error, values: { branch, kind, from, to: str(f, "to"), note }, n: (prev.n ?? 0) + 1 });
  if (branch !== "semua" && !UUID.test(branch)) return refuse("Pilih cabangnya.");
  if (!(LEAVE_KINDS as readonly string[]).includes(kind)) return refuse(COPY.kind);
  if (!isDate(from) || !isDate(to)) return refuse("Isi tanggal mulai, dan tanggal selesai bila lebih dari sehari.");
  return run(prev, f, async (db) => {
    const at = branch === "semua" ? (await myWorkBranches(db)).map((b) => b.id) : [branch];
    if (at.length === 0) throw Object.assign(new CommandError("ERR_NOT_FOUND"), { reason: "not_your_branch" });
    for (const b of at) await sendLeaveRequest(db, { branchId: b, kind: kind as LeaveKind, from, to, note }); // one transaction: every branch or none
    return at.length > 1 ? `Pengajuan terkirim untuk ${at.length} cabang. Tiap cabang menjawab sendiri.` : "Pengajuan terkirim. Jadwal Anda belum berubah sampai disetujui.";
  });
}

export async function withdrawLeaveAction(prev: AjukanState, f: FormData): Promise<AjukanState> {
  const id = str(f, "id");
  if (!UUID.test(id)) return { error: COPY.ERR_NOT_FOUND, n: (prev.n ?? 0) + 1 };
  return run(prev, f, async (db) => { await withdrawLeaveRequest(db, id); return "Pengajuan dibatalkan."; });
}
