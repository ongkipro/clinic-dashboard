// DRAFT texts that wait for the clinic's lawyer (rulebook DEPOSIT-17). Nothing here is published, shown to a patient or used by a command: the owner reads
// and prints them on /pengaturan/syarat-dp. Published texts live in legal-templates.ts and are changed only after the lawyer's answer.
export const TREATMENT_TERMS_DRAFT: { title: string; lines: string[] }[] = [
  { title: "Booking dan harga", lines: [
    "Harga dan DP ditampilkan sebelum Anda mengonfirmasi.",
    "Aturan yang berlaku untuk booking Anda adalah aturan yang ditampilkan saat Anda memesan. Bila aturan klinik berubah setelah itu, yang berlaku adalah yang lebih ringan bagi Anda.",
  ] },
  { title: "Kesehatan", lines: [
    "Dokter menentukan apakah tindakan sesuai untuk Anda. Hasil setiap orang dapat berbeda.",
    "Anda boleh bertanya dan boleh menolak tindakan. Syarat ini tidak menggantikan persetujuan tindakan yang Anda tanda tangani di klinik.",
  ] },
  { title: "Pembayaran, perubahan, dan keluhan", lines: [
    "Pembayaran, perubahan jadwal, dan DP mengikuti syarat DP yang ditampilkan saat memesan.",
    "Keluhan dan permintaan pengembalian uang dapat disampaikan ke {kontak}. Klinik tetap bertanggung jawab atas kesalahannya sendiri.",
  ] },
];
