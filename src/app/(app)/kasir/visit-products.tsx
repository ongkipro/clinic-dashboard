// The products and medicines of a visit at the cashier (P03, rulebook 26 and 27): name, quantity and price, what has a bill and what does not. Never why a medicine
// was given or how it is used.
import Link from "next/link";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell } from "../../../components/templates/person";
import { buttonVariants } from "../../../components/ui/button";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { InvoiceRow, VisitLines, VisitProduct } from "../../../modules/cashier/kasir/kasir";
import type { RenderedContext } from "../../../modules/org/context/context";
import { payState, rp } from "./labels";
import { DeclineForm } from "./product-forms";

const list = "m-0 grid min-w-0 list-none divide-y divide-border p-0";
const item = "flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0";
const small = `${buttonVariants({ variant: "outline", size: "sm" })} no-underline`;
export function productState(p: Pick<VisitProduct, "state" | "handed" | "price" | "open" | "quantity">): { label: string; tone: "success" | "warning" | "neutral" | "danger" } {
  if (p.state === "covered") return { label: "Gratis, ditanggung klinik", tone: "neutral" };
  if (p.state === "declined") return { label: "Tidak diambil", tone: "neutral" };
  if (p.state === "billed") return { label: p.handed ? "Sudah diserahkan" : "Sudah ditagih", tone: "success" };
  if (p.price === null) return { label: "Harga belum diisi", tone: "danger" };
  if (p.handed) return { label: "Sudah diserahkan, belum ditagih", tone: "warning" };
  return { label: p.open < p.quantity ? `${p.open} belum ditagih` : "Belum ditagih", tone: "warning" };
}
const note = (p: VisitProduct) => [
  p.source === "prescription" ? "Dari resep dokter" : "Pilihan pasien",
  p.state === "declined" && (p.cause === "refunded" ? "Uangnya sudah dikembalikan. Apoteker membatalkannya di apotek" : "Apoteker membatalkannya di apotek"),
  p.state === "unbilled" && p.price === null && "Owner atau admin pusat mengisi harganya di Layanan & Harga",
].filter(Boolean).join(" · ");

export function VisitProducts({ ctx, products, marks }: { ctx: RenderedContext; products: VisitProduct[]; marks: boolean }) {
  if (products.length === 0) return null;
  return (
    <FormSection title="Produk dan obat" description="Apotek menyerahkannya setelah dibayar. Tandai yang tidak jadi diambil pasien." stacked>
      <ul aria-label="Produk dan obat" className={list}>
        {products.map((p) => {
          const st = productState(p);
          return (
            <li key={p.dispensing_id} className={item}>
              <ItemCell name={`${p.name} × ${p.quantity}`} badge={<StatusBadge tone={st.tone}>{st.label}</StatusBadge>} code={note(p)} />
              <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-2">
                {p.price !== null && p.state !== "covered" && <span className="text-sm font-medium tabular-nums">{rp(p.price * p.quantity)}</span>}
                {marks && !p.handed && (p.state === "unbilled" || p.state === "declined") && <DeclineForm ctx={ctx} dispensing={p.dispensing_id} name={p.name} declined={p.state === "declined"} />}
              </span>
            </li>
          );
        })}
      </ul>
    </FormSection>
  );
}

/** On a bill, then stopped by the pharmacist: what is paid goes back, what is not paid is not taken. */
export function StoppedProducts({ rows }: { rows: VisitLines["stopped"] }) {
  if (rows.length === 0) return null;
  return (
    <FormSection title="Dibatalkan apoteker" description="Sudah ada di tagihan, tetapi tidak akan diserahkan." stacked>
      <ul aria-label="Dibatalkan apoteker" className={list}>
        {rows.map((r, i) => (
          <li key={`${r.invoice_id}:${i}`} className={item}>
            <ItemCell name={r.name} code={r.paid > 0 ? `Sudah dibayar ${rp(r.paid)}. Kembalikan uangnya dari tagihan ini` : "Belum dibayar. Batalkan tagihannya, lalu tagih ulang tanpa item ini"} />
            <Link href={`/kasir/${r.invoice_id}`} aria-label={`Buka tagihan ${r.name}`} className={`${small} ml-auto`}>Buka Tagihan</Link>
          </li>
        ))}
      </ul>
    </FormSection>
  );
}

export function LaterBills({ rows }: { rows: InvoiceRow[] }) {
  if (rows.length === 0) return null;
  return (
    <FormSection title="Tagihan lain di kunjungan ini" stacked>
      <ul aria-label="Tagihan lain" className={list}>
        {rows.map((r) => {
          const st = payState(r);
          return (
            <li key={r.id} className={item}>
              <ItemCell name={r.number ?? "Tagihan"} badge={<StatusBadge tone={st.tone}>{st.label}</StatusBadge>} />
              <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-2">
                <span className="text-sm font-medium tabular-nums">{rp(r.total)}</span>
                <Link href={`/kasir/${r.id}`} aria-label={`Lihat tagihan ${r.number ?? ""}`} className={small}>Lihat Tagihan</Link>
              </span>
            </li>
          );
        })}
      </ul>
    </FormSection>
  );
}
