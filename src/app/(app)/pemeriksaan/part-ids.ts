// The parts of the examination sheet in the address (?bagian=) and the id of its form; read by the page (server) and the forms (client).
export const PART_IDS = ["periksa", "peta-foto", "resep", "tanda-tangan"] as const;
export type PartId = (typeof PART_IDS)[number];
export const partOf = (v: unknown): PartId => PART_IDS.find((x) => x === v) ?? "periksa";
/** The draft form's id lets Tanda Tangani and the foot wait for its unsaved edits and offer its Simpan (HYG-AUDIT-86). */
export const soapFormId = (exam: string) => `soap-${exam}`;
