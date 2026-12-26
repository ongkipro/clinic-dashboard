// Permintaan Saya copy: one title, one line of detail and one outcome per request, shared by the list, the detail and Notifikasi. Pure.
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { splitName } from "../../../../components/shell/sidebar";
import type { StatusTone } from "../../../../components/ui/status-badge";
import { APPROVAL_TYPES, rupiah } from "../../../../modules/approvals/inbox";
import type { OwnRequest, OwnState } from "../../../../modules/approvals/own-requests";
import { SETTING_BY_KEY, shown } from "../../../../modules/settings/registry";
import { READERS as KASIR_READERS } from "../../kasir/labels";
import { dayLabel, LEAVE_LABEL } from "../../jadwal-staf/labels";
import { KIND_LABEL, READERS as CLINICAL_READERS } from "../../permintaan/labels";

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
export const when = (d: Date) => `${fmt.format(d)} WIB`;
export const roleName = (r: string) => (ROLE_LABEL as Record<string, string>)[r] ?? r;
export const STATE: Record<OwnState, { tone: StatusTone; label: string }> = {
  pending: { tone: "warning", label: "Menunggu" },
  confirming: { tone: "warning", label: "Menunggu konfirmasi" },
  approved: { tone: "success", label: "Disetujui" },
  declined: { tone: "danger", label: "Ditolak" },
  cancelled: { tone: "neutral", label: "Dibatalkan" },
};
export const isOpen = (r: OwnRequest) => r.state === "pending" || r.state === "confirming";

export function titleOf(r: OwnRequest): string {
  if (r.source === "approval") return APPROVAL_TYPES[r.kind]?.label ?? "Permintaan persetujuan"; // a type newer than this build still reads
  if (r.source === "clinical_request") return KIND_LABEL[r.kind] ?? "Permintaan klinis";
  if (r.source === "role_request") return "Pemberian peran";
  if (r.source === "leave_request") return LEAVE_LABEL[r.kind] ?? "Cuti atau izin";
  return "Tukar sesi paket";
}
// The name of a request in the list and on its page: the setting or the item it is about, so three changed settings are told apart. The kind
// follows it in the muted line; every other request is named by its kind.
export const headOf = (r: OwnRequest): string => (r.about?.setting || r.about?.item ? aboutOf(r) : null) ?? titleOf(r);
export const kindUnder = (r: OwnRequest): string | null => (headOf(r) === titleOf(r) ? aboutOf(r) : titleOf(r));
// What was asked for, where the proposer chose it from a list; null when the title says it all.
export function aboutOf(r: OwnRequest): string | null {
  const a = r.about;
  if (a?.setting) { const def = SETTING_BY_KEY.get(a.setting); return def ? shown(def).label : null; }
  if (a?.item) return a.item;
  if (a?.invoice) return `Tagihan ${a.invoice}`;
  if (a?.role) return `${roleName(a.role)}${a.person ? ` untuk ${a.person}` : ""}`;
  if (a?.leave_from && a.leave_to) return a.leave_from === a.leave_to ? dayLabel(a.leave_from) : `${dayLabel(a.leave_from)} – ${dayLabel(a.leave_to)}`;
  if (a?.from && a.to) return `${a.from} menjadi ${a.to}`;
  return null;
}
export function amountOf(r: OwnRequest): string | null {
  if (r.amount === null) return null;
  if (r.source !== "package_substitution") return rupiah(r.amount);
  return r.amount > 0 ? `Pasien menambah ${rupiah(r.amount)}` : r.amount < 0 ? `${rupiah(-r.amount)} masuk saldo pasien` : "Tanpa selisih harga";
}
// Who decides, for a request that still waits.
export function waitsFor(r: OwnRequest): string {
  if (r.state === "confirming") return "Menunggu penerima peran menerimanya.";
  const roles = r.source === "approval" ? (APPROVAL_TYPES[r.kind]?.approverRoles ?? []) : r.source === "role_request" ? ["owner"] : r.source === "leave_request" ? ["manager", "owner", "admin_pusat"] : ["doctor", "facility_head"];
  return roles.length ? `Menunggu keputusan ${roles.map(roleName).join(" atau ")}.` : "Menunggu keputusan.";
}
// The outcome in one line; the decider's reason is its own line.
export function outcomeOf(r: OwnRequest): string {
  if (isOpen(r)) return waitsFor(r);
  // "dr. Hendra (Penanggung Jawab)": the name's own role is left out, the sentence says it
  const who = r.deciderName ? ` oleh ${r.decidedAs ? splitName(r.deciderName, roleName(r.decidedAs).replace(/ Klinik$/, ""))[0] : r.deciderName}${r.decidedAs ? ` sebagai ${roleName(r.decidedAs)}` : ""}` : r.decidedAs ? ` oleh ${roleName(r.decidedAs)}` : "";
  return `${STATE[r.state].label}${who}${r.decidedAt ? ` · ${when(r.decidedAt)}` : ""}`;
}
// The same for a row of the list, whose badge already says the outcome.
export function decidedLine(r: OwnRequest): string {
  const who = r.deciderName ? splitName(r.deciderName, r.decidedAs ? roleName(r.decidedAs).replace(/ Klinik$/, "") : "")[0] : r.decidedAs ? roleName(r.decidedAs) : null;
  return [who && `Oleh ${who}`, r.decidedAt && when(r.decidedAt)].filter(Boolean).join(", ");
}
// Where a refusal's reason is when it is not shown here (it may hold clinical text). Permintaan Klinis never shows it to a BC
// (clinical_request_get, 0076), so a BC is sent to the person who decided.
export function reasonNote(r: OwnRequest, v: { role: string; branchId?: string | null }): string | null {
  if (r.state !== "declined" || (r.source !== "clinical_request" && r.source !== "package_substitution")) return null;
  if (r.source === "clinical_request" && v.role !== "bc") {
    if (openTarget(r, v)) return "Alasannya ada di Permintaan Klinis.";
    if (r.requestedAs !== "bc") return "Alasannya dapat dibaca di Permintaan Klinis dengan peran dan cabang saat Anda mengajukan.";
  }
  return "Alasannya bisa memuat isi klinis, jadi tidak ditampilkan di sini. Tanyakan ke dokter yang memutuskan.";
}
// The page the request belongs to, only when this role at this branch may open it.
export function openTarget(r: OwnRequest, v: { role: string; branchId?: string | null }): { label: string; href: string } | null {
  if (r.source === "clinical_request" && CLINICAL_READERS.has(v.role) && v.branchId === r.branchId) return { label: "Buka Permintaan Klinis", href: `/permintaan/${r.id}` };
  if (r.source === "package_substitution" && r.about?.patient_id && KASIR_READERS.has(v.role)) return { label: "Buka Paket & Saldo", href: `/kasir/paket-saldo/${r.about.patient_id}` };
  if (r.source === "leave_request") return { label: "Buka Jadwal Saya", href: "/saya/jadwal" };
  // Kasir and Piutang read the active branch only, or every branch for a role without one.
  if (KASIR_READERS.has(v.role) && (!v.branchId || v.branchId === r.branchId)) {
    if (r.about?.invoice_id) return { label: "Buka Tagihan", href: `/kasir/${r.about.invoice_id}` };
    if (r.about?.receivable_id) return { label: "Buka Piutang", href: `/piutang/${r.about.receivable_id}` };
  }
  return null;
}
