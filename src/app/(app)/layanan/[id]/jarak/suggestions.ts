// What the literature says per kind of treatment, shown BESIDE the empty fields and never filled in (rulebook 117 to 124). The responsible doctor decides, with
// the manual of the device or the leaflet of the product. Kinds without a line here have no suggestion.
export const SUGGESTIONS: Record<string, readonly string[]> = {
  toxin: ["Jarak minimal: 90 hari.", "Kontrol: hari ke-14."],
  filler: ["Jarak minimal: tidak ada angka umum.", "Telepon: hari ke-1. Kontrol: hari ke-14."],
  laser_ablative: ["Jarak minimal: tidak ada angka umum, ikuti manual alat.", "Telepon: hari ke-1."],
  laser_non_ablative: ["Jarak minimal: studi memakai jarak 2 sampai 6 minggu, tergantung alat. Ikuti manual alat.", "Untuk hair removal: 28 hari di wajah, 42 hari di badan."],
  peeling_chemical: ["Jarak minimal: 28 hari untuk peeling ringan, 6 bulan (180 hari) untuk peeling sedang.", "Telepon: hari ke-7."],
  microneedling: ["Jarak minimal: 28 hari.", "Telepon: hari ke-7."],
  threads: ["Jarak minimal: tidak ada angka umum.", "Kontrol: hari ke-7 dan hari ke-30."],
};
