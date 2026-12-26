// The kinds of data in Riwayat Akses (patient_access_log, 0580) in words. Pure.
const WHAT: Record<string, string> = {
  salinan: "salinan rekam medis", foto: "foto", gambar_hasil: "gambar hasil", rekam_medis: "rekam medis", pendampingan: "catatan pendampingan", resep: "resep", persetujuan: "persetujuan tindakan",
  surat: "surat", rencana: "rencana", rutinitas: "rutinitas di rumah", perkembangan: "perkembangan", nomor_hp: "nomor HP", tindakan: "catatan tindakan", lain: "data klinis lain",
};
export function openedText(what: readonly string[]): string {
  const s = [...new Set(what.map((w) => WHAT[w] ?? WHAT.lain))].sort((a, b) => a.localeCompare(b, "id")).join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
