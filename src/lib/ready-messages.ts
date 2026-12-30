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

// The ten replies to a request about personal data (/privasi/permintaan). A value that is not known yet stays a visible blank.
export const REQUEST_REPLIES = {
  received: ["Permintaan diterima", (p: P) => `Permintaan Anda tentang data pribadi kami terima pada ${p.at ?? BLANK("tanggal dan jam")}. Kami menjawab paling lambat ${p.due ?? BLANK("batas")}. Untuk melindungi data Anda, kami perlu memastikan identitas Anda lebih dulu.`],
  identity: ["Identitas belum bisa dipastikan", () => "Kami belum dapat memastikan bahwa permintaan ini dari pemilik data. Mohon datang dengan kartu identitas atau hubungi kami dari nomor yang terdaftar."],
  access: ["Data siap dilihat", () => "Data Anda sudah dapat dilihat di klinik. Bawa kartu identitas. Petugas kami siap menjelaskan isinya."],
  copy: ["Tanggal salinan siap", (p: P) => `Permintaan salinan Anda sudah kami periksa. Salinan siap pada ${p.ready ?? BLANK("tanggal")} dan dapat diambil di ${p.branch ?? BLANK("cabang")} dengan kartu identitas.`],
  corrected: ["Data diperbaiki", (p: P) => `Data berikut sudah diperbaiki pada ${p.today ?? BLANK("tanggal")}: ${p.kind ?? BLANK("jenis data, misalnya nomor HP atau alamat")}. Untuk catatan medis, catatan lama tetap disimpan bersama perbaikannya.`],
  refused: ["Belum bisa dipenuhi", (p: P) => `Permintaan Anda belum dapat kami penuhi karena ${p.reason ?? BLANK("alasan")}. Bila tidak setuju, Anda dapat menghubungi Petugas Pelindungan Data di ${p.contact ?? BLANK("kontak klinik")} atau mengadu kepada instansi yang mengawasi pelindungan data pribadi.`],
  some: ["Sebagian dipenuhi", (p: P) => `Sebagian permintaan Anda sudah kami penuhi pada ${p.today ?? BLANK("tanggal")}: ${p.kind ?? BLANK("yang sudah dipenuhi")}. Yang belum dapat kami penuhi: ${BLANK("bagian yang belum dan alasannya")}. Bila tidak setuju, Anda dapat menghubungi Petugas Pelindungan Data di ${p.contact ?? BLANK("kontak klinik")}.`],
  partly: ["Sebagian dihapus", (p: P) => `Data berikut sudah dihapus pada ${p.today ?? BLANK("tanggal")}: ${p.kind ?? BLANK("jenis data, misalnya nomor HP atau alamat")}. Rekam medis dan catatan pembayaran tetap kami simpan karena diwajibkan peraturan. Data itu tidak dipakai untuk promosi.`],
  withdrawn: ["Izin dihentikan", (p: P) => `Izin Anda untuk ${p.purpose ?? BLANK("tujuan, misalnya pesan promo")} sudah berhenti sejak ${p.since ?? BLANK("tanggal dan jam")}. Layanan Anda tidak berubah.`],
  restricted: ["Pemakaian dibatasi", (p: P) => `Pemakaian data Anda untuk ${p.purpose ?? BLANK("tujuan, misalnya pesan promo")} sudah kami hentikan sementara sejak ${p.since ?? BLANK("tanggal dan jam")}. Datanya tetap tersimpan.`],
} as const satisfies Record<string, readonly [string, (p: P) => string]>;
export type ReplyKey = keyof typeof REQUEST_REPLIES;
export const requestReply = (k: ReplyKey, p: P) => REQUEST_REPLIES[k][1](p);

// Why a request was refused, as it stands in the sentence "karena ...". A code without words stays a blank to fill in.
export const REFUSED_BECAUSE: Partial<Record<string, string>> = {
  refused_medical_record_retention_pmk24_2022: "rekam medis wajib kami simpan menurut peraturan",
  refused_statutory_tax_accounting_retention: "catatan pembayaran wajib kami simpan menurut peraturan",
  refused_unverifiable_or_unauthorized: "kami belum dapat memastikan bahwa Anda pemilik data atau walinya",
  refused_no_matching_data: "kami tidak menemukan data yang Anda maksud",
};

// Which replies fit a request, the likely next one first. A closed request gets the words of its own result only.
export function repliesFor(r: { right: string; verified: boolean; closed: boolean; outcome?: string | null }): ReplyKey[] {
  const own: Record<string, ReplyKey[]> = { access: ["copy", "access"], correction: ["corrected"], erasure: ["partly", "withdrawn"], consent_withdrawal: ["withdrawn"], restriction: ["restricted", "withdrawn"] };
  if (r.outcome === "refused") return ["refused"];
  if (r.outcome === "withdrawn") return [];
  if (r.outcome === "partially_fulfilled") return r.right === "erasure" ? own.erasure : ["some"];
  if (r.outcome) return own[r.right] ?? ["access"];
  if (!r.verified && !r.closed) return ["received", "identity", "refused"];
  return [...(own[r.right] ?? ["access"]), "refused", ...(r.closed ? [] : ["received" as const])];
}

// KlinikMu's own demo applications (/vendor/pengajuan-demo).
export const demoFirst = (p: { staff: string; contact: string; clinic: string; emailMissing?: boolean }) => {
  const who = p.staff.trim() || "tim";
  return `Halo ${p.contact}, saya ${who} dari KlinikMu. Terima kasih atas pengajuan demo untuk ${p.clinic}. Kami bisa menunjukkan sistemnya pada ${BLANK("pilihan hari dan jam 1")} atau ${BLANK("pilihan hari dan jam 2")} WIB. Mana yang cocok untuk Anda?${p.emailMissing ? " Kalau berkenan, boleh kirim alamat email Owner, supaya kami bisa mengirim tautannya bila nanti lanjut." : ""}`;
};
export const demoBefore = (clinic: string, on: Date) =>
  `Halo, ini KlinikMu. Kami masih menyimpan data pengajuan demo dari ${clinic}. Karena sudah 12 bulan sejak status terakhirnya, data itu akan kami hapus pada ${longDay(on)}. Bila Anda ingin data tetap disimpan atau punya pertanyaan, balas pesan ini.`;
export const demoAfter = (on: Date) =>
  `Halo, ini KlinikMu. Data pengajuan demo Anda sudah kami hapus pada ${longDay(on)} karena masa simpannya berakhir. Nomor ini kami hapus setelah pesan ini terkirim. Bila ada pertanyaan, balas pesan ini.`;

// ── Texts staff copy where WhatsApp does not send by itself (VW-9): one per reason of Tindak Lanjut, a bill, a receipt. No diagnosis, treatment, product or
// medicine is named (W-10). The two promotional reasons end with the way out (q-privacy-7) and are offered only with the patient's permission.
type Person = { name: string | null; branch: string | null; booking: string | null };
/** A branch is often named after the clinic ("Klinik Tirasena Kemang", "Tirasena Kemang"): then its name says both. */
const bare = (s: string) => s.toLowerCase().replace(/^(pt|klinik)\s+/, "");
const from = (clinic: string, branch: string | null) => (!branch ? clinic : bare(branch).startsWith(bare(clinic)) ? branch : `${clinic} ${branch}`);
const hello = (f: Facts, p: Person) => `Halo${p.name ? ` ${p.name}` : ""}, ini ${from(f.clinic, p.branch)}.`;
const how = (p: Person) => (p.booking ? `Balas pesan ini, atau pilih jadwal di ${p.booking}.` : "Balas pesan ini untuk memilih jadwal.");
const PROMO_OUT = "Balas BERHENTI bila tidak ingin menerima pesan promo.";
const FOLLOW: Record<string, (p: Person) => string> = {
  control_due: (p) => `Sudah waktunya Anda kontrol. ${how(p)}`,
  recall: (p) => `Sudah waktunya kunjungan Anda berikutnya. ${how(p)}`,
  member_end: () => "Masa member Anda hampir berakhir. Saldo Anda tetap ada dan bisa dipakai kapan saja. Balas pesan ini bila ingin memperpanjang.",
  package_stage: (p) => `Sesi paket Anda yang berikutnya sudah bisa dijadwalkan. ${how(p)}`,
  package_expiry: (p) => `Masa berlaku paket Anda hampir habis dan masih ada sesi yang belum dipakai. ${how(p)}`,
  instalment_locked: () => "Ada cicilan paket yang belum dibayar, jadi sesi berikutnya belum bisa dijadwalkan. Balas pesan ini bila ingin kami bantu.",
  receivable: () => "Masih ada sisa pembayaran yang belum lunas. Balas pesan ini untuk mengetahui rinciannya dan cara membayarnya.",
  plan_unselected: () => "Terima kasih sudah berkonsultasi. Ada yang ingin ditanyakan sebelum memutuskan? Tidak perlu terburu-buru, kami siap menjawab.",
  plan_stage: (p) => `Sudah waktunya tahap berikutnya dari rencana perawatan Anda. ${how(p)}`,
  no_show: (p) => `Kami menunggu Anda pada janji terakhir. Ingin menjadwalkan lagi? ${how(p)}`,
  reschedule_request: () => "Kami menerima permintaan Anda untuk mengubah jadwal. Hari dan jam berapa yang cocok untuk Anda?",
  survey_low: () => "Terima kasih atas penilaian Anda. Kami ingin mendengar apa yang kurang supaya bisa kami perbaiki. Kapan kami boleh menelepon?",
  dormant: (p) => `Sudah lama kita tidak bertemu. Ingin berkunjung lagi? ${how(p)}\n\n${PROMO_OUT}`,
  product_refill: () => `Persediaan produk Anda di rumah mungkin hampir habis. Balas pesan ini bila ingin kami siapkan lagi.\n\n${PROMO_OUT}`,
  // VF-2, VF-5
  complaint_contact: () => "Kami ingin tahu keadaan Anda sekarang. Apakah sudah membaik? Bila terasa makin berat, segera telepon kami.",
};
export const followupText = (f: Facts, rule: string, p: Person) => `${hello(f, p)} ${(FOLLOW[rule] ?? (() => "Kami ingin menindaklanjuti kunjungan Anda. Balas pesan ini bila ada yang bisa kami bantu."))(p)}`;
const RP = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
export const billText = (f: Facts, p: Person, b: { number: string; owed: number }) =>
  `${hello(f, p)} Sisa tagihan ${b.number} Anda ${RP(b.owed)}. Pembayaran bisa dilakukan di kasir. Pertanyaan: ${f.contact}.`;
export const debtText = (f: Facts, p: Person, d: { numbers: string[]; owed: number; on: string | null; more: boolean }) =>
  `${hello(f, p)} Sisa pembayaran Anda ${RP(d.owed)}${d.numbers.length ? ` untuk tagihan ${new Intl.ListFormat("id-ID").format(d.numbers)}` : ""}.${d.on ? ` ${d.more ? "Cicilan terdekat yang disepakati" : "Tanggal bayar yang disepakati"} ${d.on}.` : ""} Pembayaran bisa dilakukan di kasir. Pertanyaan: ${f.contact}.`;
export const receiptText = (f: Facts, p: Person, r: { number: string; paid: number; owed: number; at: string }) =>
  `${hello(f, p)} Terima kasih, pembayaran ${RP(r.paid)} sudah kami terima pada ${r.at}, struk ${r.number}.${r.owed > 0 ? ` Sisa tagihan ${RP(r.owed)}.` : ""} Pertanyaan: ${f.contact}.`;
// MW-13: what is left of the packages, without the name of a treatment or a package (W-10). A session kept for a coming visit is not counted as used.
export type PackageLeft = { left: number; of: number; reserved: number; until: string; owed: number };
export const packageLeftText = (f: Facts, p: Person, on: string, packages: PackageLeft[], balance: number) => {
  const one = (x: PackageLeft) => `sisa ${x.left} dari ${x.of} sesi${x.reserved > 0 ? ` (${x.reserved} sudah dipesan)` : ""}, berlaku sampai ${x.until}${x.owed > 0 ? `, belum dibayar ${RP(x.owed)}` : ""}`;
  const list = packages.length === 1 ? `Paket Anda per ${on}: ${one(packages[0])}.` : packages.length > 1 ? `Paket Anda per ${on}:\n${packages.map((x, i) => `${i + 1}. ${one(x)}`).join("\n")}` : `Per ${on} tidak ada sesi paket yang tersisa.`;
  return `${hello(f, p)} ${list}${balance > 0 ? `${packages.length > 1 ? "\n" : " "}Saldo Anda ${RP(balance)}.` : ""}${packages.length > 1 && balance === 0 ? "\n" : " "}Pertanyaan: ${f.contact}.`;
};
