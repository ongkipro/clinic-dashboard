// Penarikan Batch (N08): the facility head answers for a recall, so the role finds a batch and sees where it went, read-only. Held batches show
// at once, any other batch by its number or item name. Tracing (?lacak=) is written to the audit log as a clinical read, so it never runs by
// itself. Holding or releasing a batch stays with the pharmacist, on the item page. The list covers all branches (0558): a batch of this branch
// says where else it lies; the letter, the paper and the trace belong to the branch that has the batch.
import type { Metadata } from "next";
import { Printer, Users } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { DataTable, UntilTier } from "../../../../components/templates/data-table";
import { RowMenu } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { RECALL_MAX, type RecallRow } from "../../../../modules/inventory/recall";
import { loadRecalls } from "../data";
import { Badged, muted, NotOkState, RecallRecipients, Section } from "../frame";
import { BATCH_STATE, date, qty } from "../labels";
import { LetterForm, RecallForm } from "./letter";
import { branchLine } from "./reach";

const TITLE = "Penarikan Batch";
export const metadata: Metadata = { title: "Penarikan Batch" };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** What the letter says and by when: the patients (house rule), the return, and the outer limit counted from the letter (Peraturan BPOM 12/2026 pasal 17). */
function Letter({ b, today }: { b: RecallRow; today: string }) {
  const l = b.letter;
  if (!l) return <span className="text-sm">Belum dicatat</span>;
  const late = (d: string | null) => !!d && d < today;
  const text = "text-sm [overflow-wrap:anywhere]";
  return (
    <span className="grid min-w-0 gap-1">
      <span className={text}>{[l.class && `Kelas ${l.class}`, l.letter_no && `nomor ${l.letter_no}`, l.letter_date && date(l.letter_date)].filter(Boolean).join(", ") || "Surat belum dicatat"}</span>
      {l.contact_by ? <span className={text}>{`Hubungi penerima paling lambat ${date(l.contact_by)}`}</span> : l.class === "III" && <span className={text}>Penerima dihubungi bila suratnya meminta</span>}
      {l.returned_on ? <StatusBadge tone="success">{`Dikembalikan ${date(l.returned_on)}`}</StatusBadge>
        : l.return_by && <StatusBadge tone={late(l.return_by) ? "danger" : "warning"}>{`${late(l.return_by) ? "Terlambat, batas" : "Kembalikan paling lambat"} ${date(l.return_by)}`}</StatusBadge>}
      {!l.returned_on && l.outer_by && <span className="text-xs text-muted-foreground">{`Batas akhir penarikan ${date(l.outer_by)}`}</span>}
    </span>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadRecalls(one(q.cari), one(q.lacak));
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/penarikan" />;
  const rows = d.rows.slice(0, RECALL_MAX);
  const traced = rows.find((b) => d.recalls[b.id]);
  const trace = (id: string) => `/stok/penarikan?${new URLSearchParams({ ...(d.query && { cari: d.query }), lacak: id })}#lacak`;
  const recall = (b: RecallRow) => d.role === "pharmacist" && (
    <RecallForm ctx={d.ctx} batch={b.id} label={`${b.name}, batch ${b.batch_no}`} reach={{ branches: b.elsewhere, near: b.near }} unit={b.unit} here={{ branch: b.branch, quantity: b.quantity }} today={d.today} />
  );
  const state = (b: RecallRow) => <Badged badge={<StatusBadge tone={BATCH_STATE[b.state].tone}>{BATCH_STATE[b.state].label}</StatusBadge>}>{b.hold && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{b.hold.from ? `${b.hold.reason}. Ditarik dari ${b.hold.from}` : b.hold.reason}</span>}</Badged>;
  const left = (b: RecallRow) => (b.here && b.elsewhere.length === 0 ? qty(b.quantity, b.unit) : (
    <span className="grid min-w-0 gap-1">
      <span className="[overflow-wrap:anywhere]">{`${b.branch} ${qty(b.quantity, b.unit)}`}</span>
      {b.elsewhere.map((x) => <span key={x.branch} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{branchLine(x, b.unit)}</span>)}
    </span>
  ));
  return (
    <>
      <ListPage noun="batch" as="section" title={TITLE} subtitle={`Batch yang ditarik di semua cabang atau ditahan di ${d.branch_name}, dan siapa yang sudah menerimanya.`}
        search={{ name: "cari", label: "Cari nomor batch atau item", value: d.query, action: "/stok/penarikan" }}
        state={rows.length > 0 ? { kind: "rows" } : d.query ? { kind: "filtered-empty", message: `Tidak ada batch yang cocok dengan "${d.query}".`, clearHref: "/stok/penarikan" }
          : { kind: "empty", message: d.role === "pharmacist" ? "Tidak ada batch yang ditarik atau ditahan. Untuk menarik batch, cari nomornya di atas." : "Tidak ada batch yang ditarik atau ditahan. Batch lain bisa dicari dengan nomornya." }}>
        {traced && (
          <Section id="lacak" title={`Pelacakan ${traced.name}, batch ${traced.batch_no}`} description="Siapa saja yang sudah menerima batch ini.">
            <RecallRecipients trace={d.recalls[traced.id]} linkDispensing={d.role === "pharmacist"} />
            <a href={`/stok/penarikan/${traced.id}/ekspor`} className={`${buttonVariants({ variant: "outline", size: "sm" })} w-fit justify-self-start no-underline`}>Unduh daftar penerima (CSV)</a>
          </Section>
        )}
        <DataTable caption="Batch" from="40em" rows={rows} rowKey={(b) => b.id} columns={[
          { id: "item", label: "Item", cell: (b) => <><span className="font-medium">{b.name}</span><UntilTier at="t5">{`Batch ${b.batch_no}`}<br />{`Kedaluwarsa ${date(b.expiry)}`}</UntilTier><UntilTier at="t5">{left(b)}</UntilTier><UntilTier at="t3"><span className="mt-1 block">{state(b)}</span></UntilTier></> },
          { id: "batch", label: "Batch", at: "t5", cell: (b) => b.batch_no },
          { id: "status", label: "Status", at: "t3", cell: state },
          { id: "kedaluwarsa", label: "Kedaluwarsa", at: "t5", cell: (b) => date(b.expiry) },
          { id: "sisa", label: "Sisa", numeric: true, at: "t5", cell: left },
          { id: "surat", label: "Surat dan batas waktu", cell: (b) => (b.state === "recalled" ? <Letter b={b} today={d.today} /> : <span className="text-sm">Belum ditarik</span>) },
          // the letter is the next step; the paper and the trace wait behind "..."
          { id: "aksi", label: "Aksi", cell: (b) => {
            const paper = b.here && b.state === "recalled", name = `${b.name}, batch ${b.batch_no}`, writes = d.role === "pharmacist";
            const step = paper ? writes && <LetterForm ctx={d.ctx} batch={b.id} label={name} value={b.letter} today={d.today} />
              : b.state !== "recalled" && b.here && d.itemOf[b.id] && <Link href={`/stok/item/${d.itemOf[b.id]}#batch`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Tahan atau Tarik<span className="sr-only">{` ${name}`}</span></Link>;
            return (
              <div className="grid min-w-0 justify-items-start gap-2">
                {(b.state === "recalled" ? b.elsewhere.some((x) => x.state !== "recalled") : !b.here) && recall(b)}
                {b.here ? <div className="flex w-max items-center gap-2">
                  {step || <Link href={trace(b.id)} prefetch={false} aria-label={`Lacak penerima ${name}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Lacak Penerima</Link>}
                  {(step || paper) && <RowMenu label={`Lainnya untuk ${name}`} links={[...(step ? [{ label: "Lacak Penerima", href: trace(b.id), icon: <Users />, record: true }] : []), ...(paper ? [{ label: "Cetak Pengembalian", href: `/stok/penarikan/${b.id}/cetak?batch=${encodeURIComponent(b.batch_no)}`, icon: <Printer /> }] : [])]} />}
                </div> : <span className="text-xs text-muted-foreground">{`Penerima dilacak dari ${b.branch}`}</span>}
              </div>
            );
          } },
        ]} />
        {d.rows.length > RECALL_MAX && <p className={muted}>{`Ditampilkan ${RECALL_MAX} batch pertama. Persempit dengan nomor batch.`}</p>}
      </ListPage>
    </>
  );
}

export default function PenarikanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
