// The four dated papers of a branch in words (N07, Q22). A plain module: the pages, the actions and the client form share it.
export type PaperKind = "sertifikat_standar" | "akreditasi" | "kontrak_limbah" | "laporan_penanggung_jawab";
// needsDate: the database refuses the paper without "Berlaku sampai". No fixed period is assumed: the date is the one printed on the paper.
export const PAPERS: Record<PaperKind, { label: string; about: string; issuer: string; needsDate: boolean; dateHelp?: string }> = {
  sertifikat_standar: { label: "Sertifikat standar", about: "Izin usaha klinik dari sistem OSS untuk cabang ini.", issuer: "Diterbitkan oleh", needsDate: false, dateHelp: "Kosongkan bila tidak ada tanggal habis di dokumennya." },
  akreditasi: { label: "Akreditasi", about: "Sertifikat akreditasi klinik.", issuer: "Lembaga akreditasi", needsDate: true },
  kontrak_limbah: { label: "Kontrak limbah medis", about: "Perjanjian dengan pengangkut atau pengolah limbah medis yang berizin.", issuer: "Perusahaan pengelola", needsDate: true },
  laporan_penanggung_jawab: { label: "Laporan pergantian dokter atau penanggung jawab", about: "Bukti lapor ke dinas kesehatan saat dokter atau penanggung jawab berganti.", issuer: "Dilaporkan ke", needsDate: false, dateHelp: "Kosongkan bila laporannya tidak punya batas waktu." },
};
export const PAPER_KINDS = Object.keys(PAPERS) as PaperKind[];
export const isPaperKind = (v: unknown): v is PaperKind => typeof v === "string" && Object.hasOwn(PAPERS, v);
