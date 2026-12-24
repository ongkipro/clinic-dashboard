// Kasir ▸ Siap Ditagih (UX-12, 19:111): open visits with a confirmed selection and no issued tagihan, then the
// tagihan paid in the last two days. Row → Buat Tagihan (visit) or the tagihan. Also (HYG-AUDIT-2 R3): visits with an approved
// Tindakan Tambahan not yet billed (E1-05) and consultation visits owing the SET-6 fee (E1-08).
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BranchSelect } from "../../../components/shell/branch-select";
import { Pager, pageOf } from "../../../components/templates/data-table";
import { WorkRow } from "../../../components/templates/rows";
import { ListPage, RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { loadQueue } from "./data";
import { FindPatient, Found } from "./find-patient";
import { ConsultationForms } from "./forms";
import { ListCard, Main, NotOkState, wide } from "./frame";
import { InvoiceTable } from "./invoice-table";
import { arrived, PAYERS, rp, SEGMENTS } from "./labels";
import { NoneYet } from "./split";
import { packageSale } from "./visit-next";

// Why a consultation fee is not the next thing to bill yet (kasir_queue `waits`). The fee can still be billed for a patient who goes home now.
const WAITS = {
  package: "Paket yang dipilih belum terjual",
  bill: "Pilihan pasien atau obat belum ditagih",
  unsigned: "Pemeriksaan belum ditandatangani dokter",
} as const;

export const metadata: Metadata = { title: "Kasir" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadQueue(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Kasir" />;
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
  const bill = (label: string, name: string, href: string) => pays && (
    <Link href={href} aria-label={`${label} ${name}`} className={`${buttonVariants({ variant: "secondary", size: "sm" })} no-underline`}>{label}</Link>
  );
  // From t5 the lists of work stand at the left, what is finished beside them; the reading order stays.
  const lists = (
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", q.recent.length > 0 && "@t5/page:grid-cols-2")}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* The tab's own list always renders, so "nothing waiting" is said, never inferred from an absent section. */}
      <Found of={q.ready.map(key)}><ListCard title="Siap ditagih" note={q.ready.length === 0 ? undefined : `${q.ready.length} kunjungan menunggu tagihan`}>
        {q.ready.length === 0 ? <NoneYet message="Tidak ada kunjungan yang menunggu tagihan." /> : (
          <RowList label="Siap ditagih">
            {q.ready.map((r) => {
              const w = who(r.patient);
              const href = r.draft_id ? `/kasir/${r.draft_id}` : `/kasir/kunjungan/${r.visit_id}`;
              return <Found key={r.visit_id} of={key(r)}><WorkRow {...w} href={href} detail={about(r.patient, `Datang ${arrived(r.checked_in_at, q.now)}`)} next={bill(r.draft_id ? "Buka Draf" : "Buat Tagihan", w.name, href)} /></Found>;
            })}
          </RowList>
        )}
      </ListCard></Found>
      {/* A bill issued but not paid stands in Tagihan Terbuka only: after a lost answer or another cashier's turn this page would read as "nothing waiting". */}
      {q.open.length > 0 && (
        <ListCard title="Tagihan belum lunas" note={`${q.open.length} tagihan sudah terbit dan menunggu pembayaran.`}>
          <Link href={`/kasir/terbuka${keep}`} className={`${buttonVariants({ variant: "secondary", size: "sm" })} justify-self-start no-underline`}>Lihat Tagihan Terbuka</Link>
        </ListCard>
      )}
      {/* P03: a product or medicine no bill has yet, also after the first bill was paid. The apotek hands it over once it is paid. */}
      {q.products.length > 0 && (
        <Found of={q.products.map(key)}><ListCard title="Produk dan obat belum ditagih" note="Apotek menyerahkannya setelah dibayar.">
          <RowList label="Produk dan obat belum ditagih">
            {q.products.map((r) => {
              const w = who(r.patient);
              const href = r.draft_id ? `/kasir/${r.draft_id}` : `/kasir/kunjungan/${r.visit_id}`;
              return <Found key={r.visit_id} of={key(r)}><WorkRow {...w} href={href} detail={about(r.patient, `Datang ${arrived(r.checked_in_at, q.now)}`)} next={bill(r.draft_id ? "Buka Draf" : "Buat Tagihan", w.name, href)}
                badge={r.handed ? <StatusBadge tone="warning">Sudah diserahkan</StatusBadge> : undefined} /></Found>;
            })}
          </RowList>
        </ListCard></Found>
      )}
      {/* P17: the rest or a repeat of a prescription has no visit, so it stands in no list above */}
      {d.pickups > 0 && (
        <ListCard title="Resep menunggu tagihan" note={`${d.pickups} obat dari sisa atau ulangan resep, sudah diperiksa apoteker.`}>
          <Link href={`/kasir/jual-cepat${keep}`} className={`${buttonVariants({ variant: "secondary", size: "sm" })} justify-self-start no-underline`}>Buka di Jual Cepat</Link>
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
                  detail={about(r.patient, `${r.unbilled} belum ditagih`, r.unreleased ? `${r.unreleased} menunggu izin mulai` : "", `Datang ${arrived(r.checked_in_at, q.now)}`)}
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
              return <Found key={`${r.visit_id}:${r.item_id}`} of={key(r)}><WorkRow {...w} href={href} detail={about(r.patient, r.name ?? "Paket", `Datang ${arrived(r.checked_in_at, q.now)}`)} next={href && bill("Jual Paket", w.name, href)} /></Found>;
            })}
          </RowList>
        </ListCard></Found>
      )}
      {q.consultation_due.length > 0 && (
        <Found of={due.map(key)}><ListCard title="Biaya konsultasi" note="Ditagih bila pasien tidak membeli apa pun di kunjungan ini, sebelum kunjungan ditutup. Bebaskan bila pasien punya kontrol gratis.">
          <RowList label="Biaya konsultasi">
            {due.map((r) => {
              const forms = pays && <ConsultationForms ctx={d.ctx} visit={r.visit_id} controls={d.controls[r.visit_id] ?? []} complaints={d.complaints[r.visit_id] ?? []} />;
              return (
                <Found key={r.visit_id} of={key(r)}><WorkRow {...who(r.patient)} detail={about(r.patient, rp(r.amount), `Datang ${arrived(r.checked_in_at, q.now)}`, r.waits ? WAITS[r.waits] : "")}>
                  {r.waits && forms ? <Disclosure summary="Pasien pulang sekarang">{forms}</Disclosure> : forms}
                </WorkRow></Found>
              );
            })}
          </RowList>
        </ListCard></Found>
      )}
      </div>
      {/* kasir_queue 'recent': issued in the last two days and nothing left to pay (paid, or voided). */}
      {q.recent.length > 0 && (
        <ListCard title="Tagihan selesai" note={`${q.recent.length} tagihan lunas atau dibatalkan dalam 2 hari terakhir. Tekan nama untuk membuka tagihan dan struknya.`}>
          <div className="grid min-w-0 gap-3">
            <InvoiceTable caption="Tagihan selesai, 2 hari terakhir" rows={done.rows} />
            {done.text && <Pager text={done.text} pages={{ current: done.current, count: done.count, href: (n) => `/kasir?${new URLSearchParams({ ...(wide(d.role) ? { cabang: q.branch.id } : {}), hal: String(n) })}` }} />}
          </div>
        </ListCard>
      )}
      </div>
  );
  return (
    <ListPage as="section" title="Kasir" subtitle="Kunjungan yang siap ditagih dan tagihan yang baru selesai." tabs={SEGMENTS("kasir", d.role, keep)}
      branch={wide(d.role) && <BranchSelect ctx={d.ctx} branches={d.branches} active={q.branch.id} path="/kasir" />} state={{ kind: "rows" }}>
      {waiting.length === 0 ? lists : <FindPatient of={waiting.map(key)} open={`/kasir/terbuka${keep}`}>{lists}</FindPatient>}
    </ListPage>
  );
}

export default function KasirPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
