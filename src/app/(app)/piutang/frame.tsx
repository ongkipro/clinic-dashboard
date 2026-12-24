// Shared frame of Piutang & Refund (UX-14): the not-ok states, the patient of a row, money and labels; the page shell and the cards are the Kasir's.
import { redirect } from "next/navigation";
import { PersonCell } from "../../../components/templates/person";
import { ListPage } from "../../../components/templates/templates";
import { PermissionState } from "../../../components/ui/states";
import type { NotOk } from "./data";

export { link, Main, muted, pair } from "../kasir/frame";
// One rupiah formatter and one date format for the money pages (kasir/labels.ts).
export { day as date, rp, when } from "../kasir/labels";

export function NotOkState({ d, title }: { d: NotOk; title: string }) {
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={title} object="piutang dan refund" page="/piutang" role={d.role} />;
  if (d.kind === "not-found") return <ListPage as="section" title={title} state={{ kind: "empty", message: "Data tidak ditemukan di cabang ini.", action: "Buka Piutang & Refund", actionHref: "/piutang" }} />;
  return <ListPage as="section" title={title} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
}
export const RECEIVABLE_STATE: Record<string, [string, "warning" | "success" | "neutral"]> = {
  open: ["Terbuka", "warning"], collected: ["Lunas", "success"], written_off: ["Dihapus buku", "neutral"],
  opening_reversed: ["Impor dibatalkan", "neutral"],
};
export const REFUND_STATE: Record<string, [string, "warning" | "success" | "neutral" | "danger"]> = {
  requested: ["Diajukan", "warning"], approved: ["Disetujui", "warning"], paid: ["Dibayar", "success"], failed: ["Ditolak", "danger"],
};
export const METHOD: Record<string, string> = { cash: "Tunai", edc: "EDC", transfer: "Transfer", balance: "Saldo pasien" };
/** A record beside its list: the frame (layout.tsx) is the <main>. */
export const Pane = ({ children }: { children: React.ReactNode }) => <section className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</section>;
/** The patient of a receivable or refund, as the first cell of its row. */
export const Person = ({ p, href, more }: { p: { name: string | null; mrn: string } | null; href?: string; more?: React.ReactNode }) => (
  <PersonCell name={p?.name ?? "Pasien"} detail={(p || more) && <>{p && <span className="whitespace-nowrap">{p.mrn}</span>}{more}</>} href={href} />
);
