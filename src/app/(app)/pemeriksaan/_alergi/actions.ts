"use server";
// Allergy outside the intake (rules 108, 109; P20): Catat Alergi from the sheet, the room, the pharmacy, the BC's page and the patient profile, and the
// doctor's decision on one allergy. The database decides who may; `back` is the page that asked, re-rendered after the answer.
import { revalidatePath } from "next/cache";
import { addAllergy, type AllergyDecision, decideAllergy } from "../../../../modules/clinical/exam/exam";
import { act, type Answer, refuse, text, UUID } from "../action-context";
import { SHOWN_VERSION, STALE_VERSION } from "../labels";

const PAGE = /^\/(pemeriksaan|ruang|pendampingan|pasien|apotek\/serahkan)\/[0-9a-f-]{36}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini. Alergi hanya diputuskan oleh dokter cabang ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: STALE_VERSION,
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Belum bisa disimpan: klinik belum dibuka atau layanannya sedang dihentikan. Hubungi Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Permintaan ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  visit_closed: "Kunjungan ini sudah ditutup. Beri tahu dokter cabang ini; dokter masih bisa mencatatnya.",
  allergy: "Tulis nama alerginya, 2 sampai 200 huruf. Untuk pasien tanpa alergi, dokter memakai Hapus.",
  reason: "Tulis alasannya, 3 sampai 300 huruf.",
};
function show(f: FormData, visit: string) {
  const back = text(f, "back");
  if (PAGE.test(back)) revalidatePath(back);
  revalidatePath(`/pemeriksaan/${visit}`);
}

export async function addAllergyAction(p: Answer, f: FormData): Promise<Answer> {
  const visit = text(f, "visit");
  const value = text(f, "allergy");
  if (!UUID.test(visit)) return refuse(p, COPY.ERR_NOT_FOUND);
  if (value.length < 2 || value.length > 200) return refuse(p, COPY.allergy);
  const doctor = text(f, "ctx_r") === "doctor"; // only the words of the answer; the database knows the role
  const r = await act(p, f, (x) => ((x as { already: boolean }).already ? "Alergi ini sudah tercatat." : doctor ? "Alergi tercatat dan diverifikasi." : "Alergi tercatat. Dokter sudah diberi tahu."), COPY, (db, key) => addAllergy(db, key, visit, value));
  if (r.ok) show(f, visit);
  return r;
}

export async function decideAllergyAction(p: Answer, f: FormData): Promise<Answer> {
  const visit = text(f, "visit");
  const fact = text(f, "fact");
  const shown = text(f, "shown");
  const kind = text(f, "decision");
  if (!UUID.test(visit) || !UUID.test(fact)) return refuse(p, COPY.ERR_NOT_FOUND);
  if (!SHOWN_VERSION.test(shown)) return refuse(p, STALE_VERSION);
  const d: AllergyDecision | null = kind === "confirmed" ? { decision: "confirmed" }
    : kind === "corrected" ? { decision: "corrected", value: text(f, "value") }
    : kind === "cleared" ? { decision: "cleared", reason: text(f, "reason") } : null;
  if (!d) return refuse(p, COPY.ERR_INVALID_INPUT);
  if (d.decision === "corrected" && d.value.length < 2) return refuse(p, COPY.allergy);
  if (d.decision === "cleared" && d.reason.length < 3) return refuse(p, COPY.reason);
  const said = { confirmed: "Alergi diverifikasi.", corrected: "Koreksi alergi tersimpan.", cleared: "Alergi dihapus dari peringatan. Riwayatnya tetap tersimpan." }[d.decision];
  const r = await act(p, f, () => said, COPY, (db, key) => decideAllergy(db, key, visit, fact, d, shown));
  if (r.ok) show(f, visit);
  return r;
}
