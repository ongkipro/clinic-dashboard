// Starting texts for "Penjelasan tindakan untuk lembar persetujuan pasien" (N12, CLINICAL-23): what the patient signs for one service
// (catalog_versions.consent_template, printed by consent_text_of). The points of Permenkes 290/2008 Pasal 7(3): diagnosis and procedure, purpose,
// alternatives, risks and complications, prognosis, estimated cost. PROVISIONAL: the risks follow FDA pages on fillers and microneedling, MedlinePlus on skin
// lasers, and search summaries of the BOTOX Cosmetic label, a 2021 thread-lift meta-analysis, Mayo Clinic on peels and IV reviews
// (NOTES-b-report-2); no responsible doctor has confirmed them; the lines on the reason, the alternatives and not doing it are q-privacy-10. The save refuses the draft line and an unwritten "[isi: ...]" (draftRefusal), and the facility
// head reviews every change of this field before it is used. consent_text_of adds the general risks and the right to withdraw by itself.
import { asDraft, blanksIn, isDraftText } from "../../../lib/draft-text";
import type { Category } from "./floor";

/** otherRisk, without: the risks of the alternatives and what happens when it is not done (UU 17/2023 Pasal 293(3), q-privacy-10). */
type Text = { how: string; aim: string; other: string; otherRisk: string; without?: string; risk: string; rare?: string; result: string; help?: string };
const NOT_URGENT = "Keluhan dapat menetap atau berubah. Menunda tindakan biasanya tidak membahayakan, kecuali dokter menjelaskan lain.";
const INJECTABLES = "Tindakan lain juga dapat menimbulkan efek samping, misalnya memar, bengkak, atau iritasi.";
const PIGMENT = "warna kulit menjadi lebih gelap atau lebih terang, yang dapat bertahan lama";
const LASER: Text = {
  how: "Cahaya laser diarahkan ke kulit dengan alat. Mata saya ditutup pelindung.", aim: "Memperbaiki keluhan kulit yang sudah dijelaskan dokter.",
  other: "Krim atau obat dari dokter, peeling, atau tidak melakukan tindakan.", otherRisk: "Krim dan peeling dapat menimbulkan iritasi atau perubahan warna kulit.", risk: `Kemerahan, bengkak, rasa panas, dan ${PIGMENT}.`,
  rare: "Luka bakar, lepuh, infeksi, herpes kambuh, jaringan parut, dan cedera mata.", result: "Biasanya perlu beberapa kali tindakan.", help: "kulit melepuh, bernanah, atau sangat nyeri",
};
const LIGHT: Text = {
  how: "Kulit dibersihkan dan dirawat dari luar dengan produk atau alat.", aim: "Merawat dan membersihkan kulit atau bagian tubuh yang dirawat.", other: "Perawatan sendiri di rumah, atau tidak melakukan tindakan.",
  otherRisk: "Produk di rumah dapat menimbulkan iritasi bila tidak cocok.",
  risk: "Kemerahan, perih, atau iritasi sementara.", rare: "Reaksi alergi terhadap produk.", result: "Hasil bersifat sementara.",
};
const DRIP: Text = {
  how: "[isi: nama obat atau cairan] dimasukkan dengan jarum.", aim: "[isi: tujuan pemberian obat atau cairan]", other: "[isi: pilihan lain, misalnya obat minum], atau tidak melakukan tindakan.",
  otherRisk: "[isi: risiko pilihan lain itu]", without: "[isi: akibat bila obat atau cairan ini tidak diberikan]",
  risk: "Nyeri, memar, atau bengkak di tempat suntikan.", rare: "Infeksi sampai ke aliran darah, radang pembuluh darah, dan reaksi alergi berat yang dapat mengancam nyawa.", result: "Hasil berbeda pada setiap orang.",
  help: "sesak napas, bengkak di wajah, gatal di seluruh tubuh, pusing berat, demam, atau menggigil",
};
const TEXTS: Record<Exclude<Category, "consultation">, Text> = {
  filler: {
    how: "Bahan pengisi [isi: nama produk filler] disuntikkan di [isi: area yang disuntik].", aim: "Menambah volume atau memperbaiki bentuk area tersebut.", other: "Tindakan lain yang disarankan dokter, atau tidak melakukan tindakan.", otherRisk: INJECTABLES,
    risk: "Bengkak, memar, nyeri, benjolan, dan bentuk yang tidak simetris.",
    rare: "Infeksi, benjolan yang menetap, bahan berpindah tempat, reaksi alergi berat yang dapat mengancam nyawa, dan pembuluh darah tersumbat yang dapat menyebabkan luka atau kematian jaringan kulit, stroke, serta gangguan penglihatan sampai kebutaan (sangat jarang).",
    result: "Hasil tidak permanen dan lamanya berbeda pada setiap orang.", help: "nyeri hebat, kulit pucat atau kebiruan, penglihatan terganggu, wajah atau anggota tubuh mendadak lemah, atau sulit berbicara",
  },
  toxin: {
    how: "Toksin botulinum [isi: nama produk] disuntikkan ke otot di [isi: area yang disuntik].", aim: "Mengendurkan otot untuk mengurangi kerutan atau keluhan yang sudah dijelaskan dokter.",
    other: "Tindakan lain yang disarankan dokter, atau tidak melakukan tindakan.", otherRisk: INJECTABLES, risk: "Nyeri, memar, sakit kepala, alis atau kelopak mata turun, dan wajah tidak simetris untuk sementara.",
    rare: "Sulit menelan, berbicara, atau bernapas, dan reaksi alergi berat.", result: "Hasil bersifat sementara dan tindakan mungkin perlu diulang.", help: "sulit menelan, berbicara, atau bernapas",
  },
  threads: {
    how: "Benang [isi: jenis benang] dipasang di bawah kulit dengan jarum setelah area dibius.", aim: "Mengencangkan atau mengangkat kulit di area tersebut.", other: "Tindakan lain yang disarankan dokter, atau tidak melakukan tindakan.", otherRisk: INJECTABLES,
    risk: "Bengkak, memar, nyeri, kebas atau kesemutan, kulit berkerut atau berlekuk, dan bentuk yang tidak simetris.", rare: "Infeksi, benang teraba atau keluar dari kulit, jaringan parut, dan cedera saraf atau pembuluh darah.",
    result: "Hasil bersifat sementara.", help: "nyeri yang bertambah, bernanah, demam, atau benang keluar",
  },
  laser_ablative: { ...LASER, how: "Laser mengangkat lapisan kulit paling luar. Mata saya ditutup pelindung.", risk: `Luka terbuka selama masa pemulihan, kemerahan, bengkak, nyeri, dan ${PIGMENT}.` },
  laser_non_ablative: LASER,
  injection: DRIP,
  infusion: DRIP,
  peeling_chemical: {
    how: "Cairan [isi: nama bahan peeling] dioleskan agar lapisan luar kulit mengelupas.", aim: "Memperbaiki keluhan kulit yang sudah dijelaskan dokter.", other: "Krim dari dokter, laser, atau tidak melakukan tindakan.",
    otherRisk: "Krim dapat menimbulkan iritasi. Laser dapat menimbulkan luka bakar atau perubahan warna kulit.",
    risk: `Perih, kemerahan, pengelupasan, dan ${PIGMENT}.`, rare: "Luka bakar kimia, infeksi, herpes kambuh, dan jaringan parut.", result: "Biasanya perlu beberapa kali tindakan.",
    help: "kulit melepuh, bernanah, atau sangat nyeri",
  },
  microneedling: {
    how: "Jarum halus membuat lubang sangat kecil di kulit setelah area dibius.", aim: "Merangsang perbaikan kulit di area tersebut.", other: "Krim dari dokter, laser, atau tidak melakukan tindakan.",
    otherRisk: "Krim dapat menimbulkan iritasi. Laser dapat menimbulkan luka bakar atau perubahan warna kulit.",
    risk: `Kemerahan, bengkak, bintik darah, dan ${PIGMENT}.`, rare: "Infeksi, herpes kambuh, reaksi alergi, dan jaringan parut.", result: "Biasanya perlu beberapa kali tindakan.",
    help: "bernanah, demam, atau sangat nyeri",
  },
  facial: LIGHT,
  body_treatment: LIGHT,
};

/** Injections, threads, needling, peels and lasers: without its own text the sheet prints one general sentence (the list of consent_item_risky, 0271). */
export const needsOwnText = (category: string): boolean => Object.hasOwn(TEXTS, category) && TEXTS[category as keyof typeof TEXTS] !== LIGHT;

/** The lines a text of the clinic's own still lacks, as consent_services (0335) lists them; Indikasi of the service counts as the reason. */
export const CONSENT_LINES = ["Alasan tindakan", "Risiko pilihan lain", "Bila tidak dilakukan"] as const;
export const missingLines = (text: string, reason = ""): string[] =>
  CONSENT_LINES.filter((l) => !text.toLowerCase().includes(l.toLowerCase()) && !(l === "Alasan tindakan" && reason.trim()));

/** The starting text of a category, with its draft line and `reason` (Indikasi of the service) in its own line; null where a patient signs nothing (consultation) or no category is chosen. */
export function consentStarter(category: string, reason = ""): string | null {
  const t = Object.hasOwn(TEXTS, category) ? TEXTS[category as keyof typeof TEXTS] : null;
  if (!t) return null;
  return asDraft([
    "Saya telah mendapat penjelasan dengan bahasa yang saya pahami tentang diagnosis atau keadaan saya, dan sudah diberi kesempatan bertanya.", "",
    `Alasan tindakan: ${reason.trim() || "[isi: alasan tindakan ini disarankan]"}`, `Tujuan: ${t.aim}`, `Cara: ${t.how}`, `Pilihan lain: ${t.other}`, `Risiko pilihan lain: ${t.otherRisk}`, `Bila tidak dilakukan: ${t.without ?? NOT_URGENT}`,
    `Risiko yang sering: ${t.risk}`,
    ...(t.rare ? [`Risiko yang jarang tetapi dapat berat: ${t.rare}`] : []),
    `Hasil: ${t.result} Hasil tidak dijamin.`, "Biaya: perkiraan biaya sudah disampaikan kepada saya; jumlah akhir sesuai tagihan.",
    ...(t.help ? [`Saya segera menghubungi klinik bila ${t.help}.`] : []),
  ].join("\n"));
}

/** A consent text prints exactly as written on what the patient signs: why it cannot be saved yet, or null. */
export function draftRefusal(text: string | null | undefined): string | null {
  const blanks = blanksIn(text ?? "");
  if (blanks.length) return `Masih ada bagian yang belum ditulis: ${[...new Set(blanks)].join(", ")}. Ganti tulisan [isi: …] dengan isinya.`;
  return isDraftText(text ?? "") ? "Teks awal masih bertanda draf. Periksa isinya, lalu hapus baris [DRAF …]." : null;
}
