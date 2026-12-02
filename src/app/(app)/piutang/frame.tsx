// Shared frame of Piutang & Refund (UX-14): the not-ok states, the page shell, money and labels.
import Link from "next/link";
import { redirect } from "next/navigation";
import { ListPage } from "../../../components/templates/templates";
import { PermissionState } from "../../../components/ui/states";
import type { NotOk } from "./data";

// One rupiah formatter and one date format for the money pages (kasir/labels.ts).
export { day as date, rp, when } from "../kasir/labels";

export function NotOkState({ d, title }: { d: NotOk; title: string }) {
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState object="piutang dan refund" />;
  if (d.kind === "not-found") return <ListPage as="section" title={title} state={{ kind: "empty", message: "Data tidak ditemukan di cabang ini." }} />;
  return <ListPage as="section" title={title} state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
}
export const Main = ({ children }: { children: React.ReactNode }) => (
  <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>
);
// One back-link position for the detail pages of this area: top, above the title.
export const Back = ({ href, label }: { href: string; label: string }) => (
  <Link href={href} className="inline-flex min-h-[44px] items-center self-start font-semibold text-[var(--tint)]">{`‹ ${label}`}</Link>
);
export const card = "grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
export const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
export const RECEIVABLE_STATE: Record<string, [string, "warning" | "success" | "neutral"]> = {
  open: ["Terbuka", "warning"], collected: ["Lunas", "success"], written_off: ["Dihapus buku", "neutral"],
};
export const REFUND_STATE: Record<string, [string, "warning" | "success" | "neutral" | "danger"]> = {
  requested: ["Diajukan", "warning"], approved: ["Disetujui", "warning"], paid: ["Dibayar", "success"], failed: ["Ditolak", "danger"],
};
export const METHOD: Record<string, string> = { cash: "Tunai", edc: "EDC", transfer: "Transfer", balance: "Saldo pasien" };
export const who = (p: { name: string | null; mrn: string } | null) => (p ? `${p.name ?? "Pasien"} · ${p.mrn}` : "Pasien");
