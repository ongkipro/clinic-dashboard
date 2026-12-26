// Golongan Produk (P17): the words of the groups and of what is missing. Shared by the page, the item page and the forms.
import type { Profile } from "../../../../modules/inventory/groups";
import { CLASS_LABEL, GROUP_LABEL } from "../../apotek/labels";

export const GROUPS = ["prescription", "otc", "cosmetic", "device", "compounded"] as const;
export { CLASS_LABEL, GROUP_LABEL };
export const MISSING: Record<NonNullable<Profile["incomplete"]>, string> = {
  group: "Golongan belum dipilih", number: "Nomor izin edar belum ada", mismatch: "Nomor izin edar tidak cocok dengan golongannya", ended: "Izin edar sudah berakhir",
};
/** The facts of one product, only what was filled in. */
export const profileFacts = (p: Profile): [string, string][] => [
  ["Golongan", p.group ? GROUP_LABEL[p.group] : "Belum dipilih"], ...(p.class ? [["Jenis menurut nomor izin edar", CLASS_LABEL[p.class]] as [string, string]] : []), ["Disuntikkan", p.injectable ? "Ya" : "Tidak"],
  ...([["Produsen", p.maker], ["Bentuk sediaan", p.form], ["Kekuatan", p.strength], ["Isi kemasan", p.pack_content]] as const).flatMap(([k, v]) => (v ? [[k, v] as [string, string]] : [])),
  ...(p.no_pack_number ? [["Kemasan", "Tanpa nomor izin edar, ditahan"] as [string, string]] : []),
];
