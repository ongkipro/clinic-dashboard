// What nobody has been asked yet (GAPS N03, 0226). Plain constants and one pure function: the profile, its forms and any list that shows
// "Data belum lengkap" (Hari Ini, Antrean) use the same rule.
export const NOT_FILLED = "belum_diisi";
// The occupation of a patient nobody asked, and the words the older online bookings carry.
export const NO_OCCUPATION: readonly string[] = ["Belum diisi", "Booking online (belum dilengkapi)"];

// The missing parts of a patient record (Permenkes 24/2022 Pasal 14), as words. Empty = complete.
export function missingData(p: { identityType: string; religion: string; education: string; maritalStatus: string; occupation: string; needsGuardian?: boolean }): string[] {
  return [
    ...(p.needsGuardian ? ["wali"] : []),
    ...(p.identityType === "online_pending" || p.identityType === "opening_import" ? ["nomor identitas"] : []),
    ...(p.religion === NOT_FILLED ? ["agama"] : []), ...(NO_OCCUPATION.includes(p.occupation) ? ["pekerjaan"] : []),
    ...(p.education === NOT_FILLED ? ["pendidikan"] : []), ...(p.maritalStatus === NOT_FILLED ? ["status perkawinan"] : []),
  ];
}
