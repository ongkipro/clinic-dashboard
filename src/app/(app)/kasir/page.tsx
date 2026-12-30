// Kasir ▸ Siap Ditagih (UX-12, 19:111): open visits with a confirmed selection and no issued tagihan, then the
// tagihan paid in the last two days, with the search for any older one (AU-money-2). Row → Buat Tagihan (visit) or the tagihan. Also (HYG-AUDIT-2 R3): visits with an approved
// Tindakan Tambahan not yet billed (E1-05) and consultation visits owing the SET-6 fee (E1-08).
import type { Metadata } from "next";
import Link from "next/link";
import { Fragment, Suspense } from "react";
import { BranchSelect } from "../../../components/shell/branch-select";
import { Pager, pageOf } from "../../../components/templates/data-table";
import { WorkRow } from "../../../components/templates/rows";
import { ListPage, RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { BillSearch } from "./bill-search";
import { loadQueue } from "./data";
import { FindPatient, Found } from "./find-patient";
import { ConsultationForms } from "./consultation-forms";
import { ListCard, Main, NotOkState, wide } from "./frame";
import { InvoiceTable } from "./invoice-table";
import { arrived, PAYERS, rp, SEGMENTS, when } from "./labels";
import { NoneYet } from "./split";
import { packageSale } from "./visit-next";

// Why a consultation fee is not the next thing to bill yet (kasir_queue `waits`). The fee can still be billed for a patient who goes home now.
const WAITS = {
  package: "Paket yang dipilih belum terjual",
  bill: "Pilihan pasien atau obat belum ditagih",
  unsigned: "Pemeriksaan belum ditandatangani dokter",
} as const;

const RECENT = 50; // the cap of kasir_queue
const OPEN_SHOWN = 5; // unpaid bills on this page; the rest in Tagihan Terbuka

export const metadata: Metadata = { title: "Kasir" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadQueue(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Kasir" />;
  const tz = d.tz ?? "Asia/Jakarta";
  const q = d.q;
  const packages = q.packages ?? [];
  const due = [...q.consultation_due.filter((r) => !r.waits), ...q.consultation_due.filter((r) => r.waits)]; // what can be billed now first
  const keep = wide(d.role) ? `?cabang=${q.branch.id}` : "";
  const pays = PAYERS.has(d.role);
  const done = pageOf(q.recent, sp.hal, 10); // the work above stays in sight; the finished ones go by pages
  const who = (p: { name: string | null; mrn: string } | null) => ({ name: p ? p.name ?? "Pasien" : "Penjualan langsung", person: p !== null });
  const about = (p: { mrn: string } | null, ...rest: string[]) => [p?.mrn, ...rest].filter(Boolean).join(" · ");
  // what the search looks at: the name on the row and the record number
  const key = (r: { patient: { name: string | null; mrn: string } | null }) => `${who(r.patient).name} ${r.patient?.mrn ?? ""}`;
  const waiting = [...q.ready, ...q.products, ...d.additions, ...packages, ...due];
  const unpaid = q.open.slice(0, OPEN_SHOWN); // the oldest first
  // `now`: the one row to begin with, the first of the first list that has any.
  const bill = (label: string, name: string, href: string, now = false) => pays && (
    <Link href={href} aria-label={`${label} ${name}`} className={`${buttonVariants({ variant: now ? "default" : "outline", size: "sm" })} no-underline`}>{label}</Link>
  );
  // From t5 the lists of work stand at the left, what is finished beside them; the reading order stays.
  const lists = (
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-2">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* The tab's own list always renders, so "nothing waiting" is said, never inferred from an absent section. */}
      <Found of={q.ready.map(key)}><ListCard title="Siap ditagih" note={q.ready.length === 0 ? (waiting.length + q.open.length > 0 ? "Tidak ada kunjungan yang menunggu tagihan." : undefined) : `${q.ready.length} kunjungan menunggu tagihan`}>
        {q.ready.length === 0 ? waiting.length + q.open.length === 0 && <NoneYet message="Tidak ada kunjungan yang menunggu tagihan." /> : (
          <RowList label="Siap ditagih">
            {q.ready.map((r, i) => {
              const w = who(r.patient);
              const href = r.draft_id ? `/kasir/${r.draft_id}` : `/kasir/kunjungan/${r.visit_id}`;
              return <Found key={r.visit_id} of={key(r)}><WorkRow {...w} href={href} detail={about(r.patient, `Datang ${arrived(r.checked_in_at, q.now, tz)}`)} next={bill(r.draft_id ? "Buka Draf" : "Buat Tagihan", w.name, href, i === 0)} /></Found>;
            })}
          </RowList>
        )}
      </ListCard></Found>
      {/* A bill issued but not paid: the money the desk still waits for, also after a lost answer or another cashier's turn. */}
      {q.open.length > 0 && (
        <Found of={unpaid.map(key)}><ListCard title="Tagihan belum lunas" note={`${d.openTotal} tagihan sudah terbit dan menunggu pembayaran.`}>
          <RowList label="Tagihan belum lunas">
            {unpaid.map((r, i) => {
              const w = who(r.patient);
              const href = `/kasir/${r.id}`;
              return <Found key={r.id} of={key(r)}><WorkRow {...w} href={href} detail={<>{about(r.patient, `Sisa ${rp(r.outstanding)}${r.outstanding < r.total ? ` dari ${rp(r.total)}` : ""}`)}{[r.number, r.issued_at && when(r.issued_at, tz)].map((x) => x && <Fragment key={x}> · <span className="whitespace-nowrap">{x}</span></Fragment>)}</>}
                badge={r.void_pending ? <StatusBadge tone="warning">Pembatalan diajukan</StatusBadge> : undefined} next={!r.void_pending && bill("Terima Pembayaran", w.name, href, i === 0 && q.ready.length === 0)} /></Found>;
            })}
          </RowList>
          <Link href={`/kasir/terbuka${keep}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} justify-self-start no-underline`}>{d.openTotal > unpaid.length ? `Lihat Semua (${d.openTotal})` : "Buka Tagihan Terbuka"}</Link>
        </ListCard></Found>
      )}
      {/* P03: a product or medicine no bill has yet, also after the first bill was paid. The apotek hands it over once it is paid. */}
      {q.products.length > 0 && (
        <Found of={q.products.map(key)}><ListCard title="Produk dan obat belum ditagih" note="Apotek menyerahkannya setelah dibayar.">
          <RowList label="Produk dan obat belum ditagih">
            {q.products.map((r) => {
              const w = who(r.patient);
              const href = r.draft_id ? `/kasir/${r.draft_id}` : `/kasir/kunjungan/${r.visit_id}`;
              return <Found key={r.visit_id} of={key(r)}><WorkRow {...w} href={href} detail={about(r.patient, `Datang ${arrived(r.checked_in_at, q.now, tz)}`)} next={bill(r.draft_id ? "Buka Draf" : "Buat Tagihan", w.name, href)}
                badge={r.handed ? <StatusBadge tone="warning">Sudah diserahkan</StatusBadge> : undefined} /></Found>;
            })}
          </RowList>
        </ListCard></Found>
      )}
      {/* P17: the rest or a repeat of a prescription has no visit, so it stands in no list above */}
      {d.pickups > 0 && (
        <ListCard title="Resep menunggu tagihan" note={`${d.pickups} obat dari sisa atau ulangan resep, sudah diperiksa apoteker.`}>
          <Link href={`/kasir/jual-cepat${keep}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} justify-self-start no-underline`}>Buka di Jual Cepat</Link>
        </ListCard>
      )}
      {d.additions.length > 0 && (
        <Found of={d.additions.map(key)}><ListCard title="Tindakan tambahan" note={`${d.additions.length} kunjungan dengan tindakan yang ditambahkan dokter`}>
          <RowList label="Tindakan tambahan">
            {d.additions.map((r) => {
              const w = who(r.patient);
              const href = `/kasir/kunjungan/${r.visit_id}`;
              return (
                <Found key={r.visit_id} of={key(r)}><WorkRow {...w} href={href} next={bill("Buat Tagihan", w.name, href)}
                  detail={about(r.patient, `${r.unbilled} belum ditagih`, r.unreleased ? `${r.unreleased} menunggu izin mulai` : "", `Datang ${arrived(r.checked_in_at, q.now, tz)}`)}
                  badge={r.counted ? <StatusBadge tone="warning">Tambahan belum ditagih</StatusBadge> : undefined} /></Found>
              );
            })}
          </RowList>
        </ListCard></Found>
      )}
      {/* N01: a package of the doctor's plan the patient takes. It has its own bill, so the row leads to Jual Paket with everything filled in. */}
      {packages.length > 0 && (
        <Found of={packages.map(key)}><ListCard title="Paket dipilih" note="Paket yang dipilih pasien bersama Beauty Consultant (BC). Dijual dengan tagihan sendiri.">
          <RowList label="Paket dipilih">
            {packages.map((r) => {
              const w = who(r.patient);
              const href = r.patient ? packageSale(r) : undefined;
              return <Found key={`${r.visit_id}:${r.item_id}`} of={key(r)}><WorkRow {...w} href={href} detail={about(r.patient, r.name ?? "Paket", `Datang ${arrived(r.checked_in_at, q.now, tz)}`)} next={href && bill("Jual Paket", w.name, href)} /></Found>;
            })}
          </RowList>
        </ListCard></Found>
      )}
      {q.consultation_due.length > 0 && (
        <Found of={due.map(key)}><ListCard title="Biaya konsultasi" note="Ditagih bila pasien tidak membeli apa pun di kunjungan ini, sebelum kunjungan ditutup. Bebaskan bila pasien punya kontrol gratis.">
          <RowList label="Biaya konsultasi">
            {due.map((r) => {
              const forms = pays && <ConsultationForms tz={tz} ctx={d.ctx} visit={r.visit_id} controls={d.controls[r.visit_id] ?? []} complaints={d.complaints[r.visit_id] ?? []} />;
              return (
                <Found key={r.visit_id} of={key(r)}><WorkRow {...who(r.patient)} detail={about(r.patient, rp(r.amount), `Datang ${arrived(r.checked_in_at, q.now, tz)}`, r.waits ? WAITS[r.waits] : "")}>
                  {r.waits && forms ? <Disclosure summary="Pasien pulang sekarang">{forms}</Disclosure> : forms}
                </WorkRow></Found>
              );
            })}
          </RowList>
        </ListCard></Found>
      )}
      </div>
      {/* kasir_queue 'recent': issued in the last two days and nothing left to pay (paid, or voided), the newest 50. Older ones by the search. */}
      <ListCard anchor="cari-tagihan" title="Tagihan selesai" note={q.recent.length === 0 ? "Tagihan lunas atau dibatalkan. Cari di sini untuk struk lama, tukar item, atau metode yang salah."
        : `${q.recent.length >= RECENT ? `${RECENT} tagihan terbaru yang` : `${q.recent.length} tagihan`} lunas atau dibatalkan dalam 2 hari terakhir. Yang lebih lama dicari di sini.`}>
        <BillSearch ctx={d.ctx} tz={tz} wide={wide(d.role)} masked={d.role === "auditor"}>
          {q.recent.length === 0 ? <NoneYet message="Belum ada tagihan selesai dalam 2 hari terakhir." /> : (
            <div className="grid min-w-0 gap-3">
              <InvoiceTable tz={tz} caption="Tagihan selesai, 2 hari terakhir" rows={done.rows} />
              {done.text && <Pager text={done.text} pages={{ current: done.current, count: done.count, href: (n) => `/kasir?${new URLSearchParams({ ...(wide(d.role) ? { cabang: q.branch.id } : {}), hal: String(n) })}` }} />}
            </div>
          )}
        </BillSearch>
      </ListCard>
      </div>
  );
  // Who is ready to pay appears by itself. FindPatient stands around the lists also when nothing waits: a refresh that brings the first
  // patient, or takes the last, would otherwise draw the lists anew and drop what is typed in them.
  return (
    <>
    <WorklistRefresh />
    <ListPage as="section" title="Kasir" subtitle="Kunjungan yang siap ditagih dan tagihan yang baru selesai." tabs={SEGMENTS("kasir", d.role, keep)}
      branch={wide(d.role) && <BranchSelect ctx={d.ctx} branches={d.branches} active={q.branch.id} path="/kasir" />} state={{ kind: "rows" }}>
      {d.notes > 0 && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
          <span>Ada {d.notes} catatan dari shift sebelumnya yang belum Anda baca.</span>
          <Link href="/kasir/tutup#operan" className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Baca Catatan</Link>
        </p>
      )}
      {d.refunds > 0 && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
          <span>{`${d.refunds} refund siap dibayar.`}</span>
          <Link href={`/piutang?${new URLSearchParams({ lihat: "refund", status: "siap", ...(wide(d.role) ? { cabang: q.branch.id } : {}) })}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Buka Refund</Link>
        </p>
      )}
      <FindPatient of={[...waiting, ...unpaid].map(key)} open={`/kasir/terbuka${keep}`}>{lists}</FindPatient>
    </ListPage>
    </>
  );
}

export default function KasirPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
