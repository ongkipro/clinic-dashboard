// The parts 0352 adds to Pajak: what the clinic gave away as a PKP (T14), the income tax of the PT (T5) and the debts written off in a year (question 53).
// Information only: nothing here posts, and no tax is calculated.
import { Download } from "lucide-react";
import Link from "next/link";
import { cn } from "cn";
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type BadDebt, freeClass, type FreeClass, type FreeRow, missingOf } from "../../../../modules/tax/lists";
import type { TaxProfile } from "../../../../modules/tax/tax";
import { dayLabel, masa, rp } from "./labels";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm min-[700px]:p-6";
const h2 = "m-0 text-base font-semibold text-foreground";
const muted = "m-0 max-w-[65ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
const row = "flex min-w-0 flex-wrap justify-between gap-x-3";
const wib = (iso: string) => dayLabel(new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }));

const REASON: Record<string, string> = {
  touch_up: "Touch-up atau ulang", hadiah: "Hadiah", staf: "Staf atau keluarga", layanan: "Pelayanan kurang baik", setia: "Pasien langganan", janji_harga: "Harga yang sudah dijanjikan",
  sampel: "Tester atau sampel", lain: "Alasan lain", promo: "Promo", perawatan: "Lanjutan keluhan atau kejadian",
};
const CLASS: Record<FreeClass, [string, "warning" | "neutral"]> = { gift: ["Pemberian gratis", "warning"], sale: ["Bagian dari yang sudah dibayar", "neutral"], error: ["Kesalahan klinik", "neutral"] };

/** T14: only for a month in which the clinic was a PKP. */
export function FreeGiven({ rows, period }: { rows: FreeRow[]; period: string }) {
  const gifts = rows.filter((r) => freeClass(r.reason) === "gift");
  const unknown = gifts.filter((r) => r.cost === null || r.uncosted).length;
  const columns: [DataColumn<FreeRow>, ...DataColumn<FreeRow>[]] = [
    { id: "item", label: "Yang diberikan", fill: true, cell: (r) => (
      <span className="grid min-w-0"><span className="[overflow-wrap:anywhere]">{`${r.item}${r.unit ? ` ${r.quantity.toLocaleString("id-ID")} ${r.unit}` : r.quantity > 1 ? ` × ${r.quantity}` : ""}`}</span>
        <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{[wib(r.at), r.branch].join(" · ")}</span></span>) },
    { id: "alasan", label: "Alasan", cell: (r) => <span className="grid justify-items-start gap-1">{REASON[r.reason] ?? "Alasan lain"}<StatusBadge tone={CLASS[freeClass(r.reason)][1]}>{CLASS[freeClass(r.reason)][0]}</StatusBadge></span> },
    { id: "harga", label: "Harga jual", numeric: true, cell: (r) => (r.price === null ? "Belum ada" : rp(r.price)) },
    { id: "modal", label: "Biaya bahan", numeric: true, cell: (r) => (r.cost === null ? "Belum diketahui" : `${rp(r.cost)}${r.uncosted ? " +" : ""}`) },
    { id: "tagihan", label: "Tagihan", cell: (r) => (r.invoice_id ? <Link href={`/kasir/${r.invoice_id}`} className="text-primary underline underline-offset-2">{r.invoice ?? "Buka"}</Link> : "Tanpa tagihan") },
  ];
  return (
    <section id="diberikan-gratis" aria-label="Yang diberikan gratis" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <h2 className={h2}>{`Diberikan gratis ${masa(period)}`}</h2>
      <p className={muted}>Pemberian gratis oleh PKP tetap terutang PPN atas biayanya (harga jual dikurangi laba kotor). Kontrol atau ulang yang termasuk perawatan yang sudah dibayar di sini dianggap bagian dari penjualan itu, begitu juga konsultasi yang gratis karena pasien membeli atau memakai sesi paket. Tester dan sampel ikut dihitung. Daftar ini hanya informasi: pasien tidak ditagih dan tidak ada yang dibukukan.</p>
      {rows.length === 0 ? <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Tidak ada yang diberikan gratis pada masa ini.</p> : (
        <>
          {gifts.length > 0 && <p className="m-0 font-medium">{`${gifts.length} pemberian gratis, harga jual ${rp(gifts.reduce((t, r) => t + Number(r.price ?? 0), 0))}, biaya bahan yang diketahui ${rp(gifts.reduce((t, r) => t + Number(r.cost ?? 0), 0))}.`}</p>}
          {unknown > 0 && <p className={muted}>{`${unknown} belum punya biaya bahan yang lengkap. Biaya bahan tidak termasuk upah. Keuangan melengkapi sebelum melaporkannya di Coretax.`}</p>}
          <DataTable caption="Yang diberikan gratis" columns={columns} rows={rows} rowKey={(r) => r.id} />
        </>
      )}
    </section>
  );
}

/** T5 (PP 20/2026 Pasal 57(1), PP 55/2022 Pasal 59 and 61): turnover and which rule applies. No calculation and no setting. */
export function CompanyTax({ p }: { p: TaxProfile }) {
  if (p.book_year === undefined || p.turnover_year === undefined || p.turnover_last_year === undefined) return null;
  const last = p.book_year - 1;
  const partial = p.data_since && p.data_since > `${last}-01-01`;
  return (
    <section id="pph-badan" aria-label="PPh badan" className={panel}>
      <h2 className={h2}>PPh badan</h2>
      <dl className="m-0 grid min-w-0 gap-1.5">
        <div className={row}><dt>{`Omzet ${last}`}</dt><dd className="m-0 ml-auto tabular-nums">{rp(Number(p.turnover_last_year))}</dd></div>
        <div className={row}><dt>{`Omzet ${p.book_year} sampai hari ini`}</dt><dd className="m-0 ml-auto tabular-nums">{rp(Number(p.turnover_year))}</dd></div>
      </dl>
      {partial && <p className={muted}>{`Tagihan di aplikasi baru ada sejak ${dayLabel(p.data_since!)}, jadi omzet ${last} di sini belum tentu lengkap.`}</p>}
      <p className={muted}>Aplikasi tidak menghitung PPh badan. Umumnya PT memakai tarif 22% dari penghasilan kena pajak.</p>
      <Disclosure summary="Aturan mana yang berlaku">
        <ul className="m-0 grid max-w-[65ch] gap-2 pl-5 text-muted-foreground">
          <li>Omzet setahun sampai Rp50 miliar: tarifnya setengah (11%) untuk laba dari bagian omzet sampai Rp4,8 miliar (Pasal 31E UU PPh).</li>
          <li>PPh final 0,5%: sejak 22 April 2026 PT biasa tidak bisa lagi masuk (PP 20/2026).</li>
          <li>PT yang sudah memakainya boleh menyelesaikan 3 tahun pajak sejak terdaftar, selama omzet tahun sebelumnya dari semua cabang paling banyak Rp4,8 miliar. Bila lewat di tengah tahun, 0,5% berlaku sampai akhir tahun itu.</li>
        </ul>
        <p className={`${muted} mt-2`}>Dibaca dari peraturan per 24 Desember 2026. Penanggung jawab pajak klinik memastikan mana yang berlaku.</p>
      </Disclosure>
    </section>
  );
}

/** Question 53: the yearly list for the tax return. The names stand in the file only. */
export function BadDebts({ rows, year, masked }: { rows: BadDebt[]; year: number; masked: boolean }) {
  const lacking = rows.filter((r) => missingOf(r, masked).length > 0).length;
  return (
    <section id="piutang-tak-tertagih" aria-label="Piutang tak tertagih" className={panel}>
      <h2 className={h2}>{`Piutang tak tertagih ${year}`}</h2>
      {rows.length === 0 ? <p role="status" className={muted}>Belum ada piutang yang dihapus pada tahun ini.</p> : (
        <>
          <dl className="m-0 grid min-w-0 gap-1.5">
            <div className={row}><dt>Dihapus</dt><dd className="m-0 ml-auto tabular-nums">{`${rows.length} piutang`}</dd></div>
            <div className={`${row} font-semibold`}><dt>Jumlah</dt><dd className="m-0 ml-auto tabular-nums">{rp(rows.reduce((t, r) => t + Number(r.unpaid), 0))}</dd></div>
          </dl>
          {lacking > 0 && <p className="m-0 text-warning">{`${lacking} belum lengkap datanya. Yang kurang ditulis di berkas.`}</p>}
          <a href={`/keuangan/pajak/piutang?tahun=${year}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}><Download aria-hidden="true" className="size-4" />Unduh daftar (CSV)</a>
        </>
      )}
      <Disclosure summary="Syarat menjadi biaya untuk pajak">
        <p className={muted}>Daftar ini dilampirkan pada SPT Tahunan. Piutang sampai Rp5 juta per orang tidak perlu putusan pengadilan, perjanjian, atau pengumuman. NPWP boleh kosong sampai Rp50 juta (PMK 207/PMK.010/2015). Berkas memuat nama, tanpa nama perawatan.</p>
      </Disclosure>
    </section>
  );
}
