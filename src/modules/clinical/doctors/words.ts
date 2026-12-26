// Words of Dokter utama (CF-9). Client-safe.
export type Caution = { fact_id: string; value: string; provenance: string; sent_at: string };
/** What the clinic writes to a patient whose doctor has left: no diagnosis and no name of the treatment, because a phone is read by others. */
export const newDoctorMessage = (x: { clinic: string; branch: string; doctor: string }) =>
  `Halo, kami dari ${x.clinic}, ${x.branch}. Mulai sekarang perawatan Anda dilanjutkan oleh ${x.doctor}. Rencana dan catatan perawatan Anda sudah diteruskan, dan harganya tidak berubah karena pergantian ini. Bila Anda ingin dokter lain, balas pesan ini.`;
