// The ready messages staff copy into WhatsApp, a letter or a call (q-privacy-7, -8, -9, -12, -13). One place for the words: change them here, nothing
// that was sent changes. They name a KIND of data ("nomor HP"), never clinical content (W-10). No server imports.
export type Facts = { clinic: string; contact: string };
type P = Partial<Record<string, string>>;
const BLANK = (k: string) => `[isi: ${k}]`;
const DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "Asia/Jakarta" });
const TIME = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const longDay = (d: Date) => DAY.format(d);
export const longTime = (d: Date) => `${TIME.format(d)} WIB`;
export const KEEP_HOURS = 72; // PP 33/2026 Pasal 87(5): told at least 3x24 hours before the clearing

export const stopReply = (f: Facts) =>
  `Baik, kami tidak akan mengirim pesan promo lagi ke nomor ini. Pengingat jadwal yang Anda pesan tetap dikirim. Bila masih menerima promo, beri tahu kami di ${f.contact}.`;

export const leadReply = (f: Facts, source: string, privacyLink: string | null) =>
  `Halo, terima kasih sudah menghubungi ${f.clinic}. Kami menerima nama dan nomor Anda dari ${source}, dan memakainya untuk menjawab pertanyaan Anda. ${privacyLink ? `Cara kami menjaga data: ${privacyLink}. ` : ""}Bila tidak ingin dihubungi lagi, balas BERHENTI.`;

export const adultText = (f: Facts, name: string) =>
  `Halo ${name}, Anda sekarang berusia 18 tahun. Izin yang dulu diberikan orang tua atau wali perlu Anda perbarui sendiri. Kami akan menanyakannya pada kunjungan berikutnya. Anda boleh menyetujui, mengubah, atau menolak. Pertanyaan: ${f.contact}.`;

export const clearingBefore = (f: Facts, months: number, on: Date) =>
  `Halo, ini ${f.clinic}. Kami masih menyimpan nomor WhatsApp dan percakapan Anda. Karena sudah ${months} bulan tidak ada kontak, data itu akan kami hapus pada ${longDay(on)}. Bila Anda ingin data tetap disimpan atau punya pertanyaan, balas pesan ini atau hubungi ${f.contact}.`;
export const clearingAfter = (f: Facts, on: Date) =>
  `Halo, ini ${f.clinic}. Data kontak dan percakapan Anda sudah kami hapus pada ${longDay(on)} karena masa simpannya berakhir. Pertanyaan: ${f.contact}.`;
export const clearingAsked = (f: Facts, askedAt: Date, on: Date) =>
  `Halo, ini ${f.clinic}. Sesuai permintaan Anda pada ${longDay(askedAt)}, data berikut sudah kami hapus pada ${longDay(on)}: nama, nomor WhatsApp, catatan, dan isi percakapan. Pertanyaan: ${f.contact}.`;

// The nine replies to a request about personal data (/privasi/permintaan). A value that is not known yet stays a visible blank.
export const REQUEST_REPLIES = {
  received: ["Permintaan diterima", (p: P) => `Permintaan Anda tentang data pribadi kami terima pada ${p.at ?? BLANK("tanggal dan jam")}. Kami menjawab paling lambat ${p.due ?? BLANK("batas")}. Untuk melindungi data Anda, kami perlu memastikan identitas Anda lebih dulu.`],
  identity: ["Identitas belum bisa dipastikan", () => "Kami belum dapat memastikan bahwa permintaan ini dari pemilik data. Mohon datang dengan kartu identitas atau hubungi kami dari nomor yang terdaftar."],
  access: ["Data siap dilihat", () => "Data Anda sudah dapat dilihat di klinik. Bawa kartu identitas. Petugas kami siap menjelaskan isinya."],
  copy: ["Tanggal salinan siap", (p: P) => `Permintaan salinan Anda sudah kami periksa. Salinan siap pada ${p.ready ?? BLANK("tanggal")} dan dapat diambil di ${p.branch ?? BLANK("cabang")} dengan kartu identitas.`],
  corrected: ["Data diperbaiki", (p: P) => `Data berikut sudah diperbaiki pada ${p.today ?? BLANK("tanggal")}: ${p.kind ?? BLANK("jenis data, misalnya nomor HP atau alamat")}. Untuk catatan medis, catatan lama tetap disimpan bersama perbaikannya.`],
  refused: ["Belum bisa dipenuhi", (p: P) => `Permintaan Anda belum dapat kami penuhi karena ${p.reason ?? BLANK("alasan")}. Bila tidak setuju, Anda dapat menghubungi Petugas Pelindungan Data di ${p.contact ?? BLANK("kontak klinik")} atau mengadu kepada instansi yang mengawasi pelindungan data pribadi.`],
  partly: ["Sebagian dihapus", (p: P) => `Data berikut sudah dihapus pada ${p.today ?? BLANK("tanggal")}: ${p.kind ?? BLANK("jenis data, misalnya nomor HP atau alamat")}. Rekam medis dan catatan pembayaran tetap kami simpan karena diwajibkan peraturan. Data itu tidak dipakai untuk promosi.`],
  withdrawn: ["Izin dihentikan", (p: P) => `Izin Anda untuk ${p.purpose ?? BLANK("tujuan, misalnya pesan promo")} sudah berhenti sejak ${p.since ?? BLANK("tanggal dan jam")}. Layanan Anda tidak berubah.`],
  restricted: ["Pemakaian dibatasi", (p: P) => `Pemakaian data Anda untuk ${p.purpose ?? BLANK("tujuan, misalnya pesan promo")} sudah kami hentikan sementara sejak ${p.since ?? BLANK("tanggal dan jam")}. Datanya tetap tersimpan.`],
} as const satisfies Record<string, readonly [string, (p: P) => string]>;
export type ReplyKey = keyof typeof REQUEST_REPLIES;
export const requestReply = (k: ReplyKey, p: P) => REQUEST_REPLIES[k][1](p);

// Which replies fit a request, the likely next one first.
export function repliesFor(r: { right: string; verified: boolean; closed: boolean }): ReplyKey[] {
  const own: Record<string, ReplyKey[]> = { access: ["copy", "access"], correction: ["corrected"], erasure: ["partly", "withdrawn"], consent_withdrawal: ["withdrawn"], restriction: ["restricted", "withdrawn"] };
  if (!r.verified && !r.closed) return ["received", "identity", "refused"];
  return [...(own[r.right] ?? ["access"]), "refused", ...(r.closed ? [] : ["received" as const])];
}

// KlinikMu's own demo applications (/vendor/pengajuan-demo).
export const demoBefore = (clinic: string, on: Date) =>
  `Halo, ini KlinikMu. Kami masih menyimpan data pengajuan demo dari ${clinic}. Karena sudah 12 bulan sejak status terakhirnya, data itu akan kami hapus pada ${longDay(on)}. Bila Anda ingin data tetap disimpan atau punya pertanyaan, balas pesan ini.`;
export const demoAfter = (on: Date) =>
  `Halo, ini KlinikMu. Data pengajuan demo Anda sudah kami hapus pada ${longDay(on)} karena masa simpannya berakhir. Nomor ini kami hapus setelah pesan ini terkirim. Bila ada pertanyaan, balas pesan ini.`;
