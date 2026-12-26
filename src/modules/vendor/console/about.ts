// What a row of Catatan Aktivitas is about, in words (AU-growth-vendor-15): the page and its CSV say the same. The database names the object
// (vendor_action_about, drizzle/0609); a code without a word here stays visible by its kind. Never a person of a clinic (TEN-16).
import { ITEM_LABEL } from "../checklist/labels";
import { CHANGE, REQUEST, VALUE } from "../home/labels";

export type ActionAbout = { kind: string; text?: string | null; branch?: string | null; version?: number };
const KIND: Record<string, string> = {
  staff: "Anggota tim", staff_invite: "Undangan tim", bill: "Tagihan", transfer: "Transfer untuk tagihan", slip: "Bukti potong tagihan", payment: "Pembayaran tagihan",
  request: "Pengajuan", billing_value: "Data tagihan", notice: "Pemberitahuan", clinic_name: "Nama klinik", demo: "Pengajuan demo", domain: "Situs", check: "Langkah persiapan",
  template: "Dokumen", api_key: "Kunci API", owner_invite: "Undangan Owner", recovery: "Pemulihan akses",
};
const CODE: Record<string, Record<string, string>> = {
  request: { ...CHANGE, ...REQUEST, dual_identity: "Orang yang bekerja di dua tempat", clinical_grant: "Akses data klinis" }, billing_value: VALUE, check: ITEM_LABEL,
  template: { "kebijakan-privasi": "Kebijakan Privasi", "syarat-ketentuan": "Syarat & Ketentuan", "kebijakan-pembatalan": "Kebijakan Pembatalan", "perjanjian-pengolahan-data": "Perjanjian Pengolahan Data" },
};
export function aboutText(a: ActionAbout | null | undefined): string | null {
  if (!a) return null;
  const kind = KIND[a.kind] ?? "Data lain";
  if (!a.text) return kind;
  const words = CODE[a.kind];
  const text = words ? (Object.hasOwn(words, a.text) ? words[a.text] : a.text) : a.text;
  return `${kind}: ${text}${a.branch ? `, ${a.branch}` : ""}${a.version ? ` versi ${a.version}` : ""}`;
}
