// Pemusnahan (19 §2.9 "Pemusnahan dengan saksi & persetujuan", UX-11 action, CD-21, SET-43; HYG-NAV-2, E2-04). Pharmacist and owner. Lists
// the disposal candidates of one branch (unfit batches with stock: expired, recalled, quarantined, temperature excursion) and those
// expiring soon, with the SET-43 approval thresholds. The pharmacist records a disposal on a candidate (witness, quantity, reason); the
// database posts it or opens a `disposal` approval. The branch's disposals are listed with their state.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { CardNote } from "../../../../components/dashboard/section-card";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { factLink } from "../../pembelian/frame";
import { ApprovalLink, Badged, branchQ, link, muted, NotOkState, Section, Two } from "../frame";
import { DisposeForm } from "../forms";
import { date, nearTone, UNFIT_LABEL, when } from "../labels";
import { loadPemusnahan } from "./data";
import { candidates, daysLabel, DISPOSAL_STATE, soon } from "./model";

export const metadata: Metadata = { title: "Pemusnahan · Stok" };
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
const qf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadPemusnahan(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Pemusnahan" page="/stok/pemusnahan" />;
  const item = (id: string, name: string) => <ItemCell href={`/stok/item/${id}${branchQ(d.role, d.branch.id)}`} name={name} />;
  const cand = candidates(d.watch);
  const later = soon(d.watch);
  const past = d.disposals.disposals;
  const pending = new Map(past.filter((x) => x.state === "pending_approval").map((x) => [x.batch_id, x.approval_id]));
  const recorder = d.role === "pharmacist";
  const asked = (id: string | null) => <ApprovalLink id={id} own={d.own} decides={d.role === "owner"} />;
  const rules = d.thresholds && (
    <Section id="ambang" title="Kapan perlu persetujuan" className="gap-2">
      <p className={muted}>Batch yang ditahan (karantina), ditarik, atau suhunya menyimpang selalu perlu persetujuan. Batch kedaluwarsa perlu persetujuan mulai {rp(d.thresholds.musnah_kedua_kejadian)} sekali musnah, atau {rp(d.thresholds.musnah_kedua_bulan)} dalam sebulan. Vial, toksin, barang bernilai tinggi, dan barang tanpa harga beli juga selalu perlu persetujuan. Mulai {rp(d.thresholds.musnah_owner)}, Owner yang menyetujui. Yang mengajukan tidak bisa menyetujuinya sendiri.</p>
      <p className={muted}>{d.role === "owner" ? <>Batas ini diatur di <Link href="/pengaturan/uang" className={factLink}>Pengaturan › Uang & Kasir</Link>.</> : "Batas ini diatur Owner di Pengaturan › Uang & Kasir."}</p>
    </Section>
  );
  return (
    <Announcer>
    <ListPage as="section" title="Pemusnahan" subtitle="Batch yang tidak boleh dipakai lagi, dan yang sudah dimusnahkan."
      branch={<BranchSelect ctx={d.ctx} branches={d.stock.branches} active={d.branch.id} path="/stok/pemusnahan" />}
      side={rules ? { below: true, content: rules } : undefined}
      state={{ kind: "rows" }}>
      <Announcement />
      <Section id="calon" title={`Calon pemusnahan (${cand.length})`} description="Kedaluwarsa, ditarik, atau ditahan, dan masih ada sisanya.">
        {cand.length === 0 ? <CardNote>Tidak ada batch yang perlu dimusnahkan sekarang.</CardNote> : (
          <>
            {recorder && d.disposals.witnesses.length === 0 && <p className={muted}>Pemusnahan perlu saksi, dan belum ada staf lain di cabang ini yang bisa menjadi saksi.</p>}
            <DataTable caption="Calon pemusnahan" rows={cand} rowKey={(b) => b.id} columns={[
              { id: "item", label: "Item", cell: (b) => item(b.item_id, b.name) },
              { id: "sebab", label: "Sebab", cell: (b) => <Badged badge={<StatusBadge tone="danger">{UNFIT_LABEL[b.unfit ?? ""] ?? "Tidak layak"}</StatusBadge>}>{b.hold_reason && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{b.hold_reason}</span>}</Badged> },
              { id: "batch", label: "Batch", cell: (b) => b.batch_no },
              { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (b) => `${date(b.expiry)} (${daysLabel(b)})` },
              { id: "sisa", label: "Sisa", numeric: true, cell: (b) => `${qf.format(b.quantity)} ${b.unit}` },
              // The key holds the quantity: a part disposed leaves the batch in the list with a new rest to fill in.
              { id: "aksi", label: "Pemusnahan", cell: (b) => (pending.has(b.id) ? <span className="grid min-w-0"><span>Menunggu persetujuan</span>{asked(pending.get(b.id) ?? null)}</span>
                : recorder && d.disposals.witnesses.length > 0 ? <DisposeForm key={`${b.id}:${b.quantity}`} ctx={d.ctx} batch={b.id} label={b.batch_no} name={b.name} unit={b.unit} max={b.quantity} witnesses={d.disposals.witnesses} />
                  : "Belum dicatat"), off: (b) => !pending.has(b.id) && !recorder },
            ]} />
          </>
        )}
      </Section>
      {later.length > 0 && (
        <Section id="segera" title={`Segera kedaluwarsa (${later.length})`} description="Masih boleh dipakai. Dahulukan pemakaiannya.">
          <DataTable caption="Segera kedaluwarsa" from="32em" rows={later} rowKey={(b) => b.id} columns={[
            { id: "item", label: "Item", cell: (b) => item(b.item_id, b.name) },
            { id: "sisa-hari", label: "Sisa waktu", cell: (b) => <StatusBadge tone={nearTone(b.days_left)}>{daysLabel(b)}</StatusBadge> },
            { id: "batch", label: "Batch", cell: (b) => b.batch_no },
            { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (b) => date(b.expiry) },
            { id: "sisa", label: "Sisa", numeric: true, cell: (b) => `${qf.format(b.quantity)} ${b.unit}` },
          ]} />
        </Section>
      )}
      {past.length > 0 && (
        <Section id="riwayat" title={`Riwayat pemusnahan (${past.length === 50 ? "50 terbaru" : past.length})`} description="Yang sudah dimusnahkan atau diajukan, dengan pencatat dan saksinya.">
          <DataTable caption="Riwayat pemusnahan" rows={past} rowKey={(x) => x.id} columns={[
            { id: "item", label: "Item", cell: (x) => <ItemCell name={x.name} code={`${x.vial ? "Sisa vial, batch" : "Batch"} ${x.batch_no}${x.depot_name ? `, ${x.depot_name}` : ""}`} /> },
            { id: "status", label: "Status", cell: (x) => <Badged badge={<StatusBadge tone={DISPOSAL_STATE[x.state]?.tone ?? "neutral"}>{DISPOSAL_STATE[x.state]?.label ?? "Lainnya"}</StatusBadge>}>{x.state === "pending_approval" && x.approval_id && asked(x.approval_id)}</Badged> },
            { id: "jumlah", label: "Jumlah", numeric: true, cell: (x) => <Two a={`${qf.format(x.quantity)} ${x.unit}`} b={`sekitar ${rp(x.value)}`} /> },
            { id: "sebab", label: "Sebab", cell: (x) => <Two a={UNFIT_LABEL[x.cause] ?? "Lainnya"} b={x.reason} /> },
            { id: "dicatat", label: "Dicatat", cell: (x) => (x.requested_by_name ? <PersonCell name={x.requested_by_name} detail={when(x.requested_at)} /> : <Two a="Tidak diketahui" b={when(x.requested_at)} />) },
            { id: "berkas", label: "Berkas", cell: (x) => (x.state === "posted" ? <Link href={`/stok/pemusnahan/${x.id}/laporan`} aria-label={`Berita acara ${x.name}, batch ${x.batch_no}${x.report_due ? ", belum dilaporkan" : ""}`} className={link}>{x.report_due ? "Berita acara, belum dilaporkan" : "Berita acara"}</Link> : "Belum ada"), off: (x) => x.state !== "posted" },
            { id: "saksi", label: "Saksi", cell: (x) => (x.witness_name ? <PersonCell name={x.witness_name} /> : "Tidak diketahui"), off: (x) => !x.witness_name },
          ]} />
        </Section>
      )}
    </ListPage>
    </Announcer>
  );
}

export default function PemusnahanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat calon pemusnahan" />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
