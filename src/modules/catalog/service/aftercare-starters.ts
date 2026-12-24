// Starting texts for "Petunjuk setelah tindakan" per category (DECIDED-q-clinical 3.5, C8): plain words for the patient, always a draft (lib/draft-text.ts). The
// Penanggung Jawab Klinik reviews this field before it is in force. A category without a line here has no starting text. Change a text here; stored texts stay.
import { asDraft } from "../../../lib/draft-text";

const CALL = "Hubungi klinik bila ada keluhan. Sulit bernapas, wajah atau lidah bengkak, pandangan terganggu, atau pingsan: segera ke IGD terdekat atau telepon 119.";
const INJECTION = "Tekan bekas suntikan bila berdarah. Memar kecil wajar. Hubungi kami bila bekas suntikan merah, bengkak, atau makin nyeri. Gatal seluruh tubuh, bengkak di wajah, atau sesak: segera ke IGD.";
export const AFTERCARE: Record<string, string> = {
  facial: "Kulit bisa kemerahan beberapa jam. Jangan memencet atau menggosok wajah hari ini. Pakai tabir surya setiap pagi.",
  peeling_chemical: "Kulit bisa merah dan mengelupas 3 sampai 7 hari. Jangan dikelupas dengan tangan. Tanpa riasan 1 hari dan tanpa olahraga berat 2 hari. Pakai pelembap dan tabir surya SPF 30 atau lebih, hindari matahari langsung 2 minggu. Hentikan krim retinol dan asam sampai kulit pulih atau sesuai pesan dokter. Hubungi kami bila melepuh, bernanah, demam, atau sangat nyeri.",
  microneedling: "Kemerahan biasanya hilang dalam 5 hari. Jangan menyentuh wajah dengan tangan kotor. Tanpa riasan 1 hari dan tanpa olahraga berat, renang, atau sauna 3 hari. Pakai hanya produk yang diberikan klinik sampai kemerahan hilang. Hindari matahari langsung 1 minggu. Hubungi kami bila berdarah lebih dari 1 hari, melepuh, atau bengkak lebih dari 1 minggu.",
  laser_non_ablative: "Kulit bisa merah atau hangat beberapa jam. Tanpa air panas, sauna, dan olahraga berat 2 hari. Pakai tabir surya setiap hari dan hindari matahari langsung 2 minggu. Lepuh paling sering muncul dalam 3 hari pertama: jangan dipecah, kirim kabar ke klinik hari itu juga. Laser bulu: jangan mencabut atau waxing sampai sesi berikutnya, mencukur boleh. Ketiak: tanpa deodoran 1 hari.",
  laser_ablative: "Kulit terluka dan perlu dirawat sampai menutup. Bersihkan dan oles sesuai pesan dokter. Jangan mengelupas keropeng. Tanpa riasan sampai kulit menutup, tanpa olahraga berat 1 minggu, dan hindari matahari langsung sampai dokter mengizinkan. Hubungi kami hari itu juga bila bernanah, demam, makin nyeri, atau muncul lenting.",
  toxin: "Jangan menggosok atau memijat area suntikan dan jangan berolahraga berat hari ini. Hasil terlihat bertahap sampai 2 minggu. Datang kontrol sekitar hari ke-14. Sulit menelan, berbicara, atau bernapas: segera ke IGD, juga bila muncul beberapa minggu kemudian.",
  filler: "Bengkak dan memar ringan wajar beberapa hari. Tanpa riasan dan olahraga berat 1 hari. Jangan menggosok wajah atau tidur tengkurap 1 minggu, dan jangan memijat area 2 minggu. Kulit pucat, kebiruan, berpola jaring, makin nyeri, baal, atau pandangan terganggu: hubungi kami saat itu juga, siang atau malam. Bila tidak tersambung, langsung ke IGD.",
  threads: "Rasa tertarik biasanya hilang dalam 1 minggu dan lekukan ringan dalam 1 bulan. Tidur telentang dan jangan memijat wajah 1 minggu. Hindari membuka mulut terlalu lebar dan olahraga berat 1 minggu. Hubungi kami bila makin nyeri, hangat, bernanah, atau benang keluar.",
  injection: INJECTION, infusion: INJECTION,
};
export const aftercareStarter = (category: string): string | null => (Object.hasOwn(AFTERCARE, category) ? asDraft(`${AFTERCARE[category]}\n\n${CALL}`) : null);
