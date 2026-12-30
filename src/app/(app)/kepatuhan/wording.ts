// Words of Kepatuhan that depend on the item and on who reads it (PR-97, 07): the badge, the validity and who does the next step.
// The roles repeat compliance_may_act and compliance_may_read (0030) for the text only; row.mayAct and row.mayRead decide.
import type { StatusTone } from "../../../components/ui/status-badge";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { GATE_LABEL, type RegisterRow, STATUS_LABEL } from "../../../modules/compliance/compliance";
import { hasSample } from "./samples";

const AND = new Intl.ListFormat("id", { type: "conjunction" });
const DAY = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
export const day = (iso: string) => DAY.format(new Date(`${iso}T00:00:00+07:00`));
export const gateNames = (gates: readonly string[]) => AND.format(gates.map((g) => GATE_LABEL[g] ?? g));

// Missing evidence is work for the clinic, but not when the application provider owes it.
export const badge = (r: Pick<RegisterRow, "scope" | "status">): { tone: StatusTone; label: string } =>
  r.scope === "vendor" && r.status === "missing" ? { ...STATUS_LABEL.missing, tone: "neutral" } : STATUS_LABEL[r.status];

// A stored date outlives its approval (a new file, a rejection), so it is shown only while it means something.
// short: under a column head that already says "Berlaku sampai".
export function validity(r: Pick<RegisterRow, "status" | "validUntil">, short = false): string | null {
  if (r.status === "expired" && r.validUntil) return `${short ? "Habis" : "Masa berlaku habis"} ${day(r.validUntil)}`;
  if (r.status !== "approved") return null;
  return r.validUntil ? `${short ? "" : "Berlaku sampai "}${day(r.validUntil)}` : short ? "Tanpa batas" : "Tanpa batas waktu";
}

// Work of today: evidence that ended, ends within 60 days, was refused or taken back, or waits for this reader's decision. Evidence never handed in locks only its own
// feature and hurries nobody: the page counts it in one line.
const SOON = 60 * 86_400_000;
export const isDue = (r: Pick<RegisterRow, "scope" | "status" | "validUntil" | "mayDecide" | "mayAct">, now = Date.now()) => r.scope === "tenant"
  && (r.status === "expired" || r.status === "rejected" || r.status === "revoked" || (r.status === "submitted" && (r.mayDecide || !r.mayAct))
    || (r.status === "approved" && r.validUntil !== null && Date.parse(`${r.validUntil}T00:00:00+07:00`) - now <= SOON));

const areaRole = (area: string) => (area === "clinical" ? ROLE_LABEL.facility_head : area === "tax" || area === "accounting" ? ROLE_LABEL.finance : null);
export const handlers = (area: string) => [ROLE_LABEL.owner, areaRole(area)].filter(Boolean).join(" atau ");
export const readers = (area: string) => AND.format([ROLE_LABEL.owner, areaRole(area), ROLE_LABEL.admin_pusat, ROLE_LABEL.auditor].filter((x): x is string => !!x));

// Who does what next, for this reader; without a full stop at the end (BlockedState adds it). Null: nothing is left to do.
export function nextStep(r: Pick<RegisterRow, "scope" | "status" | "area" | "mayAct" | "mayDecide"> & { obligationKey?: string }, proposal = false, agreement = false): string | null {
  if (r.status === "approved") return null;
  if (r.scope === "vendor") return "KlinikMu yang melengkapinya; klinik tidak perlu melakukan apa pun";
  const who = handlers(r.area);
  switch (r.status) {
    case "missing":
      // 0326: the app's own proposal is enough; an adviser's paper stays welcome
      if (proposal && r.mayAct) return `Baca usulan aplikasi di bawah, isi nama dan jabatan, lalu tanda tangani. Setelah itu ${who} mengaktifkannya; yang menandatangani tidak mengaktifkan sendiri selama ada orang lain yang berwenang. Surat dari ${r.area === "legal" || r.area === "privacy" ? "advokat" : "konsultan"} boleh diunggah, tetapi tidak wajib`;
      if (proposal) return `${who} yang membaca usulan aplikasi, menandatangani, dan mengaktifkannya`;
      // D3 (0036): the uploader approves only when nobody else in the clinic could.
      return r.mayAct ? `${r.obligationKey === "processor_agreement_signed" ? (agreement ? "Unduh naskahnya di bawah, tanda tangani, lalu unggah" : "Minta naskahnya ke KlinikMu, tanda tangani, lalu unggah") : r.area === "privacy" && r.obligationKey && hasSample(r.obligationKey) ? "Cetak contohnya, lengkapi, tanda tangani, lalu unggah" : r.area === "clinical" || r.area === "operations" ? "Unggah dokumen yang sudah ditandatangani" : "Unggah bukti dari ahlinya"}. Setelah itu ${who} menyetujuinya; pengunggah tidak menyetujui berkasnya sendiri selama ada orang lain yang berwenang` : `${who} yang mengunggah dan menyetujuinya`;
    case "submitted":
      return r.mayDecide ? (proposal ? "Baca usulan atau berkas yang diajukan, lalu aktifkan atau tolak" : "Periksa berkasnya, lalu setujui atau tolak")
        : r.mayAct ? `Anda ${proposal ? "yang mengajukannya" : "pengunggah berkas terbaru"}, jadi orang lain dengan peran ${who} yang menyetujuinya`
        : `${who} yang memeriksa dan menyetujuinya`;
    case "expired":
      return r.mayDecide ? "Masa berlakunya habis. Unggah bukti baru, atau setujui lagi bila isinya masih berlaku"
        : r.mayAct ? `Masa berlakunya habis. Unggah bukti baru, atau minta orang lain dengan peran ${who} menyetujui lagi berkas Anda`
        : `Masa berlakunya habis. ${who} yang memperbaruinya`;
    default: {
      const what = r.status === "rejected" ? "Bukti terakhir ditolak" : "Persetujuannya dicabut";
      return r.mayAct ? `${what}; alasannya ada di Keputusan. ${proposal ? "Tanda tangani lagi usulan aplikasi, atau unggah bukti" : "Unggah bukti"} yang sudah diperbaiki` : `${what}. ${who} yang mengunggah bukti baru`;
    }
  }
}
