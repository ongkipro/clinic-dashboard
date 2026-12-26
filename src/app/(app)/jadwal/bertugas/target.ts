// Where the old address of Bertugas Hari Ini leads: the view of today in Jadwal Dokter, at the same branch.
export const bertugasHref = (cabang?: string | string[]) => `/jadwal/dokter?${new URLSearchParams({ tampilan: "hari-ini", ...(typeof cabang === "string" ? { cabang } : {}) })}`;
