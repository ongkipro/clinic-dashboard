// Kredensial labels and rules shown in the forms (UX-3; T-050), shared by the server pages, the server
// actions and the client forms. A plain module: a non-component export of a "use client" module reaches a
// Server Component only as a client reference, and a "use server" module may export only async functions.
export const KIND_LABEL: Record<string, string> = { str: "STR", sip: "SIP", sipp: "SIPP", sipa: "SIPA", sertifikat: "Sertifikat" };
export const PROFESSION_LABEL: Record<string, string> = {
  dokter: "Dokter", dokter_gigi: "Dokter gigi", perawat: "Perawat", bidan: "Bidan", apoteker: "Apoteker", tenaga_kesehatan_lain: "Tenaga kesehatan lain", terapis: "Terapis kecantikan",
};
// The professions each kind may carry (the table check in migrations 0068 and 0447).
export const KIND_PROFESSIONS: Record<string, readonly string[]> = {
  str: ["dokter", "dokter_gigi", "perawat", "bidan", "apoteker", "tenaga_kesehatan_lain"],
  sip: ["dokter", "dokter_gigi", "bidan", "tenaga_kesehatan_lain"],
  sipp: ["perawat"],
  sipa: ["apoteker"],
  sertifikat: ["terapis"],
};
// Kinds that belong to the person: no branch, and the end date may stay empty. The others are for one branch and always end.
export const PERSONAL: readonly string[] = ["str", "sertifikat"];
// Why the viewer cannot verify a credential, in words (review r1 P2-1; plan r1 P3-1).
export const DECIDE_BLOCKED: Record<string, string> = {
  holder: "Ini izin Anda sendiri, jadi orang lain yang memeriksanya.",
  recorder: "Anda yang mencatat izin ini, jadi orang lain yang memeriksanya.",
  inviter: "Anda yang mengundang staf ini, jadi orang lain yang memeriksa izinnya.",
  facility_head: "Penanggung Jawab Klinik cabang ini yang memeriksanya.",
};
