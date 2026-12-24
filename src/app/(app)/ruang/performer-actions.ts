"use server";
// Koreksi Pelaksana (0255): signed with the second factor, as a treatment note (record-actions.ts). The database decides who may sign and who can be named.
import { correctRecordPerformer } from "../../../modules/treatment/performer";
import { type PaperState, runPaper, stay, str, UUID } from "../pelimpahan/run";
import { STEP_UP } from "./record-copy";
import { roomProof } from "./step-up";

const reasons: Record<string, string> = {
  reason: "Tulis alasannya, 3 sampai 500 huruf.", performer: "Staf itu tidak bertugas sebagai dokter, perawat, atau terapis di cabang ini. Pilih staf lain.",
  same_performer: "Nama itu sudah tercatat sebagai pelaksana. Pilih staf lain.", performer_only: "Hanya pelaksana yang tercatat atau dokter supervisinya yang dapat mengoreksi.",
  not_finished: "Selesaikan tindakan lebih dulu.", step_up_required: STEP_UP, second_factor_required: "Pasang autentikator di Profil & Keamanan sebelum menandatangani.",
};
export async function performerAction(p: PaperState, f: FormData): Promise<PaperState> {
  const [execution, staff, reason] = ["execution", "staff", "reason"].map((k) => str(f, k));
  if (!UUID.test(execution)) return stay(p, "Tindakan tidak ditemukan. Muat ulang halaman.");
  if (!UUID.test(staff)) return stay(p, "Pilih staf yang mengerjakan tindakan.");
  if (reason.length < 3 || reason.length > 500) return stay(p, reasons.reason);
  const proof = await roomProof(str(f, "totp_code"), true);
  if (!proof) return stay(p, STEP_UP);
  return runPaper(p, f, "Koreksi pelaksana ditandatangani. Minta manajer atau Keuangan memindahkan komisinya.", { path: "/ruang/[visitId]", reasons },
    (db, key) => correctRecordPerformer(db, key, execution, staff, reason, proof));
}
