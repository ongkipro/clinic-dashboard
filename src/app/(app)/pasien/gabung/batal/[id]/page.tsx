// Batalkan Penggabungan (P19, PR-85; rulebook 33): the undo of one merge with the money made since. Records officer only. Before: whose each
// visit or payment is, and what comes back. After: what came back and what the owner still decides. Amounts and dates only, no treatment names.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ListPage, PageTitle } from "../../../../../../components/templates/templates";
import { SECTION_H2, SURFACE_CARD } from "../../../../../../components/ui/form-styles";
import { SuccessNotice } from "../../../../../../components/ui/states";
import { StatusBadge } from "../../../../../../components/ui/status-badge";
import type { MergeView } from "../../../../../../modules/patients/merge/merge";
import { loadUndo } from "./data";
import { UndoForm } from "./forms";
import { movedText, openText, rp } from "./model";

export const metadata: Metadata = { title: "Batalkan Penggabungan — Clinic Dashboard" };
const TITLE = "Batalkan Penggabungan";
const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
// lazy: merges carry no branch zone; Jakarta clock labelled WIB, as on Gabung Data Ganda.
const at = (d: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(d))} WIB`;
const SHORT = { open: { tone: "warning", label: "Menunggu owner" }, restored: { tone: "success", label: "Sudah diganti klinik" }, refused: { tone: "neutral", label: "Ditolak owner" } } as const;

function Undone({ v }: { v: MergeView }) {
  const others = movedText(v.counts ?? {});
  const s = v.shortage;
  return (
    <section aria-labelledby="hasil" className={`grid min-w-0 content-start gap-4 ${SURFACE_CARD}`}>
      <h2 id="hasil" className={SECTION_H2}>Yang sudah dilakukan</h2>
      <dl className="m-0 grid min-w-0 gap-x-8 gap-y-4 text-sm @min-[38rem]:grid-cols-2">
        {([["Data dipisahkan", at(v.undone_at!)], [`Saldo kembali ke ${v.merged.name}`, rp(v.moved ?? 0)], [`Ikut kembali ke ${v.merged.name}`, others ?? "Tidak ada"],
          ["Kekurangan", s ? <span key="s" className="flex min-w-0 flex-wrap items-center gap-2">{`${rp(s.amount)} untuk ${s.person === "merged" ? v.merged.name : v.survivor.name}`}<StatusBadge tone={SHORT[s.state].tone}>{SHORT[s.state].label}</StatusBadge></span> : "Tidak ada"]] as [string, React.ReactNode][]).map(([k, x]) => (
          <div key={k} className="grid min-w-0 gap-0.5"><dt className="text-muted-foreground [overflow-wrap:anywhere]">{k}</dt><dd className="m-0 font-medium [overflow-wrap:anywhere]">{x}</dd></div>
        ))}
      </dl>
    </section>
  );
}

export default async function BatalGabungPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string }> }) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const d = await loadUndo(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "penggabungan data pasien", page: "/pasien/gabung" }} />;
  if (d.kind === "not-found") return <ListPage title={TITLE} state={{ kind: "empty", message: "Penggabungan tidak ditemukan.", action: "Gabung Data Ganda", actionHref: "/pasien/gabung" }} />;
  const { view: v } = d;
  const desk = openText(v);
  return (
    <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={TITLE} subtitle={`${v.survivor.name} (${v.survivor.mrn}) dan ${v.merged.name} (${v.merged.mrn}), digabung ${at(v.merged_at)}.`}
        back={{ label: "Gabung Data Ganda", href: `/pasien/gabung?${new URLSearchParams({ a: v.survivor.id, b: v.merged.id })}` }} />
      {v.undone_at && q.ok === "1" && <SuccessNotice message="Penggabungan dibatalkan. Uang yang belum terpakai sudah kembali ke pemiliknya." />}
      {v.undone_at ? <Undone v={v} /> : <UndoForm ctx={d.ctx} v={v} />}
      {desk && <p className={muted}>{`${desk} ${v.undone_at ? "masih" : "akan tetap"} atas nama ${v.survivor.name}. Bila milik ${v.merged.name}, minta resepsionis membuat yang baru atas nama ${v.merged.name}, supaya alergi yang tampil benar.${v.appointments ? " Janji yang lama dibatalkan manajer cabang sebagai kendala klinik, supaya DP tidak hangus." : ""}`}</p>}
      {v.visits > 0 && <p className={muted}>{`${v.visits} kunjungan yang dibuat selama digabung ${v.undone_at ? "tetap" : "akan tetap"} tercatat pada ${v.survivor.name}. Minta dokter memeriksa rekam medisnya dan menambahkan adendum bila isinya milik ${v.merged.name}.`}</p>}
    </main>
  );
}
