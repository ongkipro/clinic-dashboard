// The texts of the card "Bila Terjadi Reaksi" (DECIDED-q-clinical section 4, with the sources: anaphylaxis guideline M9, filler consensus M1, burns and fainting M14).
// A proposal the clinic's own doctor signs on paper; nobody outside the clinic approved it. Change a text here, print and sign the card again.
export const REACTIONS: readonly { sign: string; steps: readonly string[] }[] = [
  { sign: "Alergi berat: gatal, bentol, atau bengkak BERSAMA sesak, pusing berat, pingsan, atau muntah hebat. Atau mendadak sesak atau tekanan darah turun setelah suntikan.", steps: [
    "Hentikan tindakan. Panggil dokter dan 119.",
    "Suntik adrenalin 1 mg/mL ke OTOT paha luar, jangan ke pembuluh darah: dewasa 0,5 mL, usia 6 sampai 12 tahun 0,3 mL.",
    "Baringkan. Bila sesak, posisi duduk. Bila hamil, miring ke kiri. Jangan disuruh berdiri. Beri oksigen.",
    "Ulangi setelah 5 sampai 15 menit bila belum membaik.",
    "Antihistamin dan deksametason bukan pengganti adrenalin. Pasien tetap dibawa ke IGD."] },
  { sign: "Gatal saja, tanpa tanda lain.", steps: ["Hentikan tindakan, panggil dokter, awasi napas dan tekanan darah."] },
  { sign: "Pembuluh darah tersumbat setelah filler: kulit pucat, pola jaring, nyeri.", steps: [
    "Hentikan suntikan. Panggil dokter sekarang. Catat jam, area, dan produk. Jangan dikompres es.",
    "Telepon rumah sakit rujukan sekarang dan sebutkan \"sumbatan pembuluh darah setelah filler\".",
    "Gangguan penglihatan atau lemah satu sisi: langsung ke IGD rumah sakit, hitungan menit."] },
  { sign: "Luka bakar karena laser, IPL, atau peeling.", steps: [
    "Hentikan. Untuk peeling, pakai dulu penetral dari produknya. Dinginkan dengan air mengalir 20 menit, bukan es. Jangan memecah lepuh.",
    "Dokter memeriksa hari itu juga, foto dicatat, telepon besok.", "Luka luas, dalam, atau melepuh di wajah: ke IGD."] },
  { sign: "Pingsan karena takut atau nyeri.", steps: [
    "Baringkan, kaki ditinggikan. Bila hamil, miring ke kiri. Periksa napas dan nadi.", "Bila tidak sadar dalam 1 menit, telepon 119 dan perlakukan sebagai darurat."] },
];
