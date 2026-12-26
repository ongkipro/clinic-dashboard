// Produk Belum Ditagih (0256, rulebook 88): the list behind "Selisih penyerahan produk" of Buku Besar. Finance settles each one once with a
// reason; what was settled stays below. The branch, day, product and bill number identify a hand-over; no patient is named here.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ItemCell } from "../../../../../components/templates/person";
import { ListPage } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { PeriodBar } from "../../period-bar";
import { day, rp } from "../labels";
import { loadHandovers, period } from "./data";
import { SettleForm } from "./form";
import { CAUSE, causesOf } from "./labels";

export const metadata: Metadata = { title: "Produk Belum Ditagih" };
const TITLE = "Produk Belum Ditagih";
const SUBTITLE = "Sudah diserahkan ke pasien, belum ada di tagihan.";
const BACK = { label: "Jurnal & Buku Besar", href: "/keuangan/buku-besar" };
const list = "m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border bg-card p-0";
const qf = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 });
const local = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

function Entry({ title, facts, cost, badge, children }: { title: string; facts: string[]; cost: number; badge?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="grid min-w-0 gap-2 p-4">
      <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <ItemCell name={title} badge={badge} code={facts.join(" · ")} />
        <span className="text-sm tabular-nums">{`Harga modal ${rp(cost)}`}</span>
      </span>
      {children}
    </li>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const f = period(await searchParams);
  const x = await loadHandovers(f);
  if (x.kind === "redirect") redirect(x.to);
  if (x.kind === "forbidden") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "permission", object: "produk belum ditagih", page: "/keuangan/buku-besar", role: x.role }} />;
  if (x.kind !== "ok") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "filtered-empty", message: "Filter tidak dapat dipakai.", clearHref: "/keuangan/buku-besar/penyerahan" }} />;
  const { open, settled, can_settle } = x.list;
  const facts = (h: { branch_id: string; handed_at: string; quantity: number }) => [x.branches[h.branch_id] ?? "Cabang", `diserahkan ${day(local(h.handed_at))}`, `${qf.format(h.quantity)} unit`];
  return (
    <ListPage as="section" title={TITLE} back={BACK} subtitle={SUBTITLE}
      toolbar={<PeriodBar action="/keuangan/buku-besar/penyerahan" from={f.from} to={f.to} branches={Object.entries(x.branches).map(([id, name]) => ({ id, name }))} branch={f.branch} />}
      state={open.length + settled.length === 0 ? { kind: "empty", message: `Semua produk yang diserahkan ${day(f.from)} – ${day(f.to)} sudah ada di tagihan.`, action: "Kembali ke Buku Besar", actionHref: BACK.href } : { kind: "rows" }}>
      {open.length > 0 && (
        <section aria-labelledby="belum" className="grid min-w-0 gap-3">
          <h2 id="belum" className="m-0 text-base font-semibold text-foreground">{`Belum diselesaikan (${open.length})`}</h2>
          <ul className={list}>
            {open.map((h) => (
              <Entry key={h.dispensing_id} title={h.name} facts={facts(h)} cost={h.cost} badge={h.waiting && <StatusBadge tone="warning">Menunggu Owner</StatusBadge>}>
                {can_settle && !h.waiting && (
                  <SettleForm ctx={x.ctx} id={h.dispensing_id} name={h.name} causes={causesOf(h)}
                    lines={h.lines.map((l) => ({ id: l.line_id, label: `${l.number}, ${day(local(l.issued_at))}, ${qf.format(l.quantity)} unit` }))} />
                )}
                {can_settle && !h.waiting && h.visit_open && <p className="m-0 text-xs text-muted-foreground">Kunjungannya masih terbuka. Produk ini masih bisa ditagih di Kasir.</p>}
              </Entry>
            ))}
          </ul>
        </section>
      )}
      {settled.length > 0 && (
        <section aria-labelledby="selesai" className="grid min-w-0 gap-3">
          <h2 id="selesai" className="m-0 text-base font-semibold text-foreground">{`Sudah diselesaikan (${settled.length})`}</h2>
          <ul className={list}>
            {settled.map((h) => (
              <Entry key={h.dispensing_id} title={h.name} facts={[...facts(h), CAUSE[h.cause], ...(h.number ? [`tagihan ${h.number}`] : [])]} cost={h.cost}>
                <p className="m-0 text-sm [overflow-wrap:anywhere]">{`${h.note} (${h.by ?? "Keuangan"}, ${day(local(h.settled_at))})`}</p>
              </Entry>
            ))}
          </ul>
        </section>
      )}
    </ListPage>
  );
}

export default function PenyerahanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} back={BACK} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
