// Pajak ▸ Coretax (UX-22 ▸ Pajak, 17 :187, 19 :181, PR-98; T-106): the tenant's PKP status and, per tax month, the Coretax XML documents built
// from frozen facts — digunggung end-consumer faktur, named-buyer faktur (no rows: no buyer tax identity is recorded), returns, and the
// clinic's cancellation register. Blocked with "Aturan pajak belum disetujui" until the coretax_export gate opens (PR-97). Readers: owner,
// finance, auditor; owner and finance download (audited, logged with the SHA-256 of the bytes, which stands under "Detail teknis"). A closed
// export is said once, with what opens it; the documents and the history are one table each.
import { cn } from "cn";
import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { ListPage } from "../../../../components/templates/templates";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormNotice } from "../../../../components/ui/form-notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { DOC_KINDS, type CoretaxStatus } from "../../../../modules/accounting/coretax/coretax";
import { Figures } from "../figures";
import { READERS, loadPajak, period, thisMonth } from "./data";
import { dayLabel, DOC, EXPORT_REFUSAL, masa, REFUSED, rp, when } from "./labels";
import { FormMonthPicker } from "../../../../components/ui/form-month";
import { BadDebts, CompanyTax, FreeGiven } from "./lists";
import { BalanceVatPanel, BookYear, MonthsPanel, OwnDocuments } from "./parts";

export const metadata: Metadata = { title: "Pajak" };
const TITLE = "Pajak";
const SUBTITLE = "Status PKP, PPN keluaran, dan berkas untuk Coretax per masa pajak.";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm min-[700px]:p-6";
const note = "block max-w-[65ch] font-normal [overflow-wrap:anywhere]";
const warn = "rounded-[var(--radius-field)] bg-warning-soft px-3 py-2 font-normal text-warning [overflow-wrap:anywhere]";

function Blocked({ s, owner }: { s: CoretaxStatus; owner: boolean }) {
  if (!s.block) return null;
  return (
    <section aria-label="Ekspor Coretax terkunci" className={panel}>
      <div className="flex min-w-0 flex-wrap items-center gap-2"><h2 className="m-0 text-base font-semibold text-foreground">Ekspor Coretax</h2><StatusBadge tone="locked">Terkunci</StatusBadge></div>
      <p className="m-0 font-medium [overflow-wrap:anywhere]" role="status">{REFUSED[s.block]}</p>
      {s.block === "gate_closed" && (
        <>
          <p className={muted}>{`Terbuka setelah bukti berikut disetujui: ${s.missing.join(", ") || "aturan PPN"}.`}</p>
          <Link href="/kepatuhan?status=semua" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}>Buka Kepatuhan &amp; Pendapat Ahli</Link>
        </>
      )}
      {s.block === "npwp_missing" && (
        <p className={muted}>
          {owner ? <>Isi NPWP klinik di <Link href="/pengaturan/pajak" className="font-medium text-primary underline underline-offset-2">Pengaturan › Pajak</Link>.</> : "Minta Owner mengisi NPWP klinik di Pengaturan › Pajak."}
        </p>
      )}
      {s.block === "not_pkp" && <p className={muted}>Tidak ada tagihan yang terbit sebagai PKP pada masa ini, dan klinik tidak berstatus PKP.</p>}
    </section>
  );
}

type Kind = (typeof DOC_KINDS)[number];
function Docs({ s, canExport }: { s: CoretaxStatus; canExport: boolean }) {
  const r = s.docs.retail;
  const pending = (k: Kind) => k === "retail" && r.pending > 0;
  const figure = (k: Kind, v: string) => (s.docs[k].bounds_exceeded ? "Tidak ditampilkan" : v);
  const columns: [DataColumn<Kind>, ...DataColumn<Kind>[]] = [
    { id: "dokumen", label: "Dokumen", cell: (k) => (
      <span className="grid min-w-0 gap-1">
        {DOC[k].title}
        <span className={`${note} text-xs text-muted-foreground`}>{DOC[k].detail}</span>
        {s.docs[k].bounds_exceeded && <span className={warn} role="status">{`${REFUSED.bounds_exceeded}. Ekspor tidak tersedia; hubungi KlinikMu.`}</span>}
        {pending(k) && <span className={warn} role="status">{`${REFUSED.discount_pending} (${r.pending} item). Ekspor menunggu keputusannya.`}</span>}
        {k === "retail" && r.mismatch > 0 && (
          <span className={`${note} text-muted-foreground`} role="status">{`${r.mismatch} baris punya PPN yang berbeda Rp1 dari rumus DJP (12% × DPP Nilai Lain). Nilai di dokumen tetap PPN yang tercatat di tagihan; periksa sebelum unggah.`}</span>
        )}
      </span>
    ) },
    { id: "baris", label: "Baris", numeric: true, cell: (k) => figure(k, String(s.docs[k].n)) },
    { id: "dpp", label: "DPP", numeric: true, cell: (k) => figure(k, rp(s.docs[k].base)) },
    { id: "ppn", label: "PPN", numeric: true, cell: (k) => figure(k, rp(s.docs[k].vat)) },
    // no `download` on the link: a refusal brings the reader back here with the reason. The named-buyer faktur is downloadable with zero rows: its empty ListOfTaxInvoice is the structural document (r2 P1)
    ...(canExport && !s.block ? [{ id: "ekspor", label: "Ekspor", cell: (k: Kind) => {
      const d = s.docs[k];
      return (d.n > 0 || k === "faktur") && !pending(k) && !d.bounds_exceeded
        ? <a href={`/keuangan/pajak/ekspor?masa=${s.period}&dokumen=${k}`} aria-label={`Ekspor XML ${DOC[k].title}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}><Download aria-hidden="true" className="size-4" />Ekspor XML</a>
        : "Tidak ada";
    } }] : []),
  ];
  return <DataTable caption="Dokumen Coretax" columns={columns} rows={[...DOC_KINDS]} rowKey={(k) => k} />;
}

const HISTORY: [DataColumn<CoretaxStatus["history"][number]>, ...DataColumn<CoretaxStatus["history"][number]>[]] = [
  { id: "dokumen", label: "Dokumen", cell: (h) => <span className="grid min-w-0"><span>{`${DOC[h.kind].title} · ${masa(h.period)}`}</span><span className="text-xs font-normal text-muted-foreground">{h.basis === "recorded" ? "Menurut bulan uang diterima atau layanan diserahkan" : "Menurut bulan tagihan terbit"}</span></span> },
  { id: "waktu", label: "Diekspor", cell: (h) => `${when(h.at)} · ${h.by}` },
  { id: "baris", label: "Baris", numeric: true, cell: (h) => h.rows },
  { id: "dpp", label: "DPP", numeric: true, cell: (h) => rp(h.base) },
  { id: "ppn", label: "PPN", numeric: true, cell: (h) => rp(h.vat) },
  { id: "teknis", label: "Detail teknis", cell: (h) => <Disclosure summary="Sidik berkas"><p className={`${muted} max-w-56 text-left font-mono text-xs`}>{`SHA-256 ${h.sha256}`}</p></Disclosure> },
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const sp = await searchParams;
  const p = period(sp);
  const refusal = typeof sp.ekspor === "string" && Object.hasOwn(EXPORT_REFUSAL, sp.ekspor) ? EXPORT_REFUSAL[sp.ekspor] : undefined;
  const x = await loadPajak(p);
  if (x.kind === "redirect") redirect(x.to);
  if (x.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pajak", page: "/keuangan/pajak", roles: [...READERS] as Role[], role: x.role }} />;
  if (x.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Masa pajak tidak dapat dipakai.", clearHref: "/keuangan/pajak" }} />;
  const { s, profile, ctx } = x;
  const canExport = x.role === "owner" || x.role === "finance";
  const owner = x.role === "owner";
  // a clinic that is no PKP and has nothing filed or billed with VAT needs none of the Coretax parts
  const noVat = !s.is_pkp && !x.free && s.history.length === 0 && !s.own_documents?.length && s.docs.retail.pending === 0 && DOC_KINDS.every((k) => s.docs[k].n === 0 && !s.docs[k].bounds_exceeded);
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "rows" }} toolbar={(
      <form method="get" action="/keuangan/pajak" aria-label="Pilih masa pajak" data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
        <label className="min-w-0 max-w-[14rem] flex-[1_1_9rem]"><span className="sr-only">Masa pajak</span><FormMonthPicker name="masa" defaultValue={s.period} max={thisMonth()} className="border-border text-sm" /></label>
        <Button type="submit" variant="outline" size="sm">Terapkan</Button>
      </form>
    )}>
      {refusal && <FormNotice answer={{ error: refusal }} />}
      <Figures items={[
        { id: "pkp", label: "Status PKP", value: s.is_pkp ? "PKP" : "Bukan PKP", note: s.is_pkp && s.pkp_effective_from ? `Sejak ${dayLabel(s.pkp_effective_from)}` : "Profil pajak klinik" },
        // F1-16 (PR-24): the 12-month turnover a non-PKP clinic watches against the Rp4,8 miliar PKP threshold
        ...(profile ? [{ id: "omzet", label: "Omzet 12 bulan", value: rp(profile.turnover_12m), note: `Per ${dayLabel(profile.as_of)}${profile.data_since ? `. Tagihan di aplikasi sejak ${dayLabel(profile.data_since)}` : ""}${profile.turnover_opening ? ", ditambah omzet yang diisi Keuangan" : ""}` }] : []),
        // r3 (review b26b1ff0): beyond the supported ceiling the status carries no totals — never show them as Rp0
        ...(!s.is_pkp && s.docs.retail.n === 0 ? [] : [s.docs.retail.bounds_exceeded
          ? { id: "ppn", label: "PPN keluaran masa ini", value: "Melebihi batas", note: `${masa(s.period)} · total tidak ditampilkan (di atas batas yang didukung)` }
          : { id: "ppn", label: "PPN keluaran masa ini", value: rp(s.docs.retail.vat), note: `${masa(s.period)} · digunggung` }]),
      ]} />
      {profile && profile.warning !== "none" && (
        <p role="status" className="m-0 flex flex-wrap items-center gap-2">
          <StatusBadge tone={profile.warning === "over" ? "danger" : "warning"}>{profile.warning === "over" ? "Melewati batas PKP" : "Mendekati batas PKP"}</StatusBadge>
          <span className="text-sm [overflow-wrap:anywhere]">
            {profile.warning === "over"
              ? "Omzet 12 bulan sudah melewati Rp4,8 miliar. Bila omzet tahun ini juga lewat, klinik wajib menjadi PKP. Penanggung jawab pajak klinik mendaftarkan di Coretax."
              : "Omzet 12 bulan sudah di atas Rp4 miliar, mendekati batas PKP Rp4,8 miliar."}
          </span>
        </p>
      )}
      {profile && <BookYear p={profile} ctx={ctx} />}
      {s.is_pkp && profile && !profile.tax_address && (
        <p role="status" className={warn}>Struk dan tagihan klinik PKP harus memuat alamat terdaftar PT. {owner ? <>Isi di <Link href="/pengaturan/pajak" className="font-medium underline underline-offset-2">Pengaturan › Pajak</Link>.</> : "Minta Owner mengisinya di Pengaturan › Pajak."}</p>
      )}
      {!noVat && <Blocked s={s} owner={owner} />}

      {/* from t4 the exports so far stand beside the documents */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      {noVat ? (
        <section aria-label="PPN dan Coretax" className={panel}>
          <h2 className="m-0 text-base font-semibold text-foreground">PPN dan Coretax</h2>
          <p className={muted}>Klinik bukan PKP, jadi tidak memungut PPN dan tidak perlu berkas Coretax. Klinik wajib menjadi PKP bila omzet satu tahun buku, semua cabang, melewati Rp4,8 miliar. Boleh juga lebih awal.</p>
          {owner && <Link href="/pengaturan/pajak" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}>Buka Pengaturan Pajak</Link>}
        </section>
      ) : (
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid min-w-0 gap-1">
        <h2 className="m-0 text-base font-semibold text-foreground">{`Dokumen Coretax ${masa(s.period)}`}</h2>
        <p className={muted}>DPP dan PPN diambil dari catatan saat terjadi, bukan dari harga atau pengaturan hari ini. Nomor faktur (NSFP) diberikan DJP setelah unggah. Ekspor tidak mengubah tagihan.</p>
      </div>
      <Docs s={s} canExport={canExport} />
      {!canExport && <p className={muted}>Mode baca: auditor melihat status dan riwayat ekspor tanpa mengunduh.</p>}
      {/* 19:181 "Kategori PPN per item": the category is set per catalogue item, where it is edited */}
      <p className={muted}>
        Kategori PPN tiap layanan, produk dan paket diatur di katalog{(owner || x.role === "admin_pusat") ? <> (<Link href="/katalog" className="font-medium text-primary underline underline-offset-2">Katalog & Harga</Link>)</> : ""}.
      </p>
      {x.free && <FreeGiven rows={x.free} period={s.period} />}
      <OwnDocuments s={s} ctx={ctx} today={new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })} />
      </div>
      )}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <MonthsPanel s={s} />
      <BalanceVatPanel b={x.saldo} pkp={s.is_pkp} ctx={ctx} />
      {profile && <CompanyTax p={profile} />}
      <BadDebts rows={x.lost} year={Number(s.period.slice(0, 4))} masked={x.role === "auditor"} />
      {!noVat && <>
      <h2 className="m-0 text-base font-semibold text-foreground">Riwayat ekspor</h2>
      {s.history.length === 0 ? (
        <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Belum ada ekspor Coretax.</p>
      ) : (
        <DataTable caption="Riwayat ekspor Coretax" columns={HISTORY} rows={s.history} rowKey={(h) => `${h.at}-${h.sha256}`} />
      )}
      </>}
      </div>
      </div>
    </ListPage>
  );
}

export default function PajakPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
