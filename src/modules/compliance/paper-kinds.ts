// The papers of a branch in words (N07, Q22; the three open kinds of 0387, of which a branch keeps several, each under its own name). A plain module: the pages, the actions and the client form share it.
export type PaperKind = "sertifikat_standar" | "akreditasi" | "kontrak_limbah" | "laporan_penanggung_jawab" | OpenKind;
export type OpenKind = "sop" | "perjanjian" | "lain";
// needsDate: the database refuses the paper without "Berlaku sampai". No fixed period is assumed: the date is the one printed on the paper.
export const PAPERS: Record<PaperKind, { label: string; about: string; issuer: string; needsDate: boolean; dateHelp?: string; nameHint?: string }> = {
  sertifikat_standar: { label: "Sertifikat standar", about: "Izin usaha klinik dari sistem OSS untuk cabang ini.", issuer: "Diterbitkan oleh", needsDate: false, dateHelp: "Kosongkan bila tidak ada tanggal habis di dokumennya." },
  akreditasi: { label: "Akreditasi", about: "Sertifikat akreditasi klinik.", issuer: "Lembaga akreditasi", needsDate: true },
  kontrak_limbah: { label: "Kontrak limbah medis", about: "Perjanjian dengan pengangkut atau pengolah limbah medis yang berizin.", issuer: "Perusahaan pengelola", needsDate: true },
  laporan_penanggung_jawab: { label: "Laporan pergantian dokter atau penanggung jawab", about: "Bukti lapor ke dinas kesehatan saat dokter atau penanggung jawab berganti.", issuer: "Dilaporkan ke", needsDate: false, dateHelp: "Kosongkan bila laporannya tidak punya batas waktu." },
  sop: { label: "SOP atau kebijakan", about: "Prosedur kerja atau kebijakan klinik yang sedang berlaku.", issuer: "Ditetapkan oleh", needsDate: false, dateHelp: "Isi tanggal tinjau ulang bila ada, supaya muncul pengingat.", nameHint: "Contoh: SOP sterilisasi alat" },
  perjanjian: { label: "Perjanjian atau kontrak", about: "Sewa tempat, servis alat, kerja sama, atau kontrak staf.", issuer: "Dibuat dengan", needsDate: false, dateHelp: "Kosongkan bila tidak ada tanggal habisnya.", nameHint: "Contoh: Sewa ruko" },
  lain: { label: "Dokumen lain", about: "Dokumen lain yang tanggalnya perlu diingat, misalnya isi ulang APAR.", issuer: "Diterbitkan oleh", needsDate: false, dateHelp: "Kosongkan bila tidak ada tanggal habis di dokumennya.", nameHint: "Contoh: Isi ulang APAR lantai 1" },
};
export const PAPER_KINDS = Object.keys(PAPERS) as PaperKind[];
export const OPEN_KINDS: readonly OpenKind[] = ["sop", "perjanjian", "lain"];
export const isOpenKind = (k: PaperKind): k is OpenKind => (OPEN_KINDS as readonly string[]).includes(k);
export const FIXED_KINDS = PAPER_KINDS.filter((k) => !isOpenKind(k));
export const isPaperKind = (v: unknown): v is PaperKind => typeof v === "string" && Object.hasOwn(PAPERS, v);
