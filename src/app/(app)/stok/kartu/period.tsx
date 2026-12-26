// The period of Kartu Stok (N08): the two dates of the form, the balance before and after it, and where Unduh CSV goes.
import { cn } from "cn";
import Link from "next/link";
import { buttonVariants } from "../../../../components/ui/button";
import { FormDateRangePicker } from "../../../../components/ui/form-date-range";
import { LIMIT_REACHED } from "../../keuangan/export-refusal";
import { date, qty } from "../labels";

// Everyone who reads the card, without the auditor (reads without export, as in Keuangan).
export const CARD_EXPORTERS = new Set(["owner", "admin_pusat", "finance", "purchasing", "manager", "pharmacist"]);
const REFUSAL: Record<string, string> = {
  isian: "Unduhan tidak dibuat: periode atau itemnya tidak benar.",
  akses: "Unduhan tidak dibuat: peran Anda tidak dapat mengunduh kartu stok.",
  data: "Unduhan tidak dibuat: item tidak ditemukan di cabang ini.",
  banyak: "Unduhan tidak dibuat: lebih dari 10.000 catatan. Pilih periode yang lebih pendek.",
  batas: LIMIT_REACHED,
};

/** The period, both dates or none (`all`: the card without them, once a period is chosen). */
export const CardPeriodFields = ({ from, to, all }: { from: string | null; to: string | null; all: string }) => (
  <>
    <FormDateRangePicker key={`${from}:${to}`} defaultFrom={from ?? ""} defaultTo={to ?? ""} maxDays={null} aria-label="Periode kartu stok" wrapperClassName="w-auto min-w-0 max-[699px]:w-full" />
    {(from || to) && <Link href={all} className={cn(buttonVariants({ variant: "ghost" }), "order-last no-underline")}>Semua Tanggal</Link>}
  </>
);

/** Where Unduh CSV goes: the item, branch and period on screen. */
export const exportHref = (o: { item: string; branch: string | null; from: string | null; to: string | null }) =>
  `/stok/kartu/ekspor?${new URLSearchParams({ item: o.item, ...(o.branch && { cabang: o.branch }), ...(o.from && { dari: o.from }), ...(o.to && { sampai: o.to }) })}`;
export const refusalText = (code: string | undefined) => (code && Object.hasOwn(REFUSAL, code) ? REFUSAL[code] : null);
/** "Saldo sebelum 1 Des 2026: 40 pcs · Saldo akhir 31 Des 2026: 25 pcs" */
export const balances = (o: { unit: string; from: string | null; to: string | null; opening: number | null; closing: number }) =>
  [o.from && o.opening !== null && `Saldo sebelum ${date(o.from)}: ${qty(o.opening, o.unit)}`, `Saldo ${o.to ? `akhir ${date(o.to)}` : "sekarang"}: ${qty(o.closing, o.unit)}`].filter(Boolean).join(" · ");
