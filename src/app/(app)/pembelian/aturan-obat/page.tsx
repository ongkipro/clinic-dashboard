// Aturan Pembelian Obat (STOCK-29, STOCK-33; 0234): from which date the medicine rules hold at a branch, and the written delegations by which a
// pharmacy worker confirms medicine for the pharmacist. The pharmacist and the owner; reached from Penerimaan.
import type { Metadata } from "next";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { PageTitle } from "../../../../components/templates/templates";
import { CARD_PAIRS } from "../../../../components/templates/tiers";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { ItemCell } from "../../../../components/templates/person";
import { Section } from "../../stok/frame";
import { loadRules } from "../data";
import { AskBranch, branchQ, factLink, Main, muted, NotOkState } from "../frame";
import { date } from "../labels";
import { DelegationForm, DelegationRevoke, RulesStartForm } from "../rules-forms";

export const metadata: Metadata = { title: "Aturan Pembelian Obat" };
const TITLE = "Aturan Pembelian Obat";
const RULES = [
  "PO berisi obat ditandatangani Apoteker cabang yang SIPA-nya masih berlaku.",
  "Obat hanya dibeli dari pemasok yang izin dan sertifikatnya masih berlaku.",
  "Obat masuk stok setelah Apoteker, atau petugas farmasi dengan surat pelimpahan, memeriksa dan mengonfirmasinya.",
  "Obat yang datang tanpa surat pesanan tetap dicatat, tetapi batchnya ditahan sampai Apoteker memeriksanya.",
  "Untuk barang lain, yang membuat PO tidak menerima barangnya sendiri.",
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { cabang } = await searchParams;
  const d = await loadRules(typeof cabang === "string" ? cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/po" who="rules" />;
  if (!d.delegations) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/po" who="rules" />;
  const { facts: f, delegations: x } = d;
  const back = { label: "Penerimaan", href: `/pembelian/penerimaan${d.all ? "" : branchQ(d.p.role, d.branch.id)}` };
  if (d.all) return <><PageTitle title={TITLE} back={back} /><AskBranch branches={d.p.branches} path="/pembelian/aturan-obat" /></>;
  const state = f.rules_on ? (f.next && !f.next.active ? `Berlaku, berhenti ${date(f.next.starts_on)}` : "Berlaku") : f.next?.active ? `Mulai ${date(f.next.starts_on)}` : "Belum berlaku";
  return (
    <>
      <PageTitle title={TITLE} subtitle={d.branch.name} back={back} status={{ tone: f.rules_on ? "success" : "warning", label: state }}
        actionSlot={<BranchSelect ctx={d.ctx} branches={d.p.branches} active={d.branch.id} path="/pembelian/aturan-obat" />} />
      <div className={CARD_PAIRS}>
      <Section id="aturan-isi" title="Yang diwajibkan" description={f.rules_on ? "Berlaku untuk cabang ini sekarang." : "Belum diwajibkan di cabang ini. Pastikan SIPA Apoteker dan izin pemasok obat sudah dicatat sebelum memulainya."}>
        <ul className="m-0 list-disc space-y-1.5 pl-5 text-sm">{RULES.map((r) => <li key={r}>{r}</li>)}</ul>
        {f.rules_on && f.next && !f.next.active && f.can_start && <><p className={muted}>{`Aturan ini akan berhenti ${date(f.next.starts_on)}. Simpan tanggal hari ini bila aturannya tetap berlaku.`}</p>
          <RulesStartForm ctx={d.ctx} branch={d.branch.id} today={f.today} active keep /></>}
        {!f.rules_on && !f.next?.active && f.can_start && <RulesStartForm ctx={d.ctx} branch={d.branch.id} today={f.today} active />}
        {(f.rules_on && !(f.next && !f.next.active) || !f.rules_on && f.next?.active) && (f.can_end ? <RulesStartForm ctx={d.ctx} branch={d.branch.id} today={f.today} active={false} /> : <p className={muted}>Hanya Owner yang dapat menghentikan aturan ini.</p>)}
      </Section>
      <Section id="aturan-pelimpahan" title={`Surat pelimpahan (${x.rows.length})`} description="Apoteker melimpahkan konfirmasi penerimaan obat secara tertulis kepada petugas farmasi di cabang ini.">
        {x.rows.length === 0 ? <p className={muted}>Belum ada surat pelimpahan.</p> : (
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border rounded-[var(--radius-group)] border border-border p-0">
            {x.rows.map((r) => {
              const live = !r.revoked_at && r.valid_until >= f.today;
              return (
                <li key={r.id} className="grid min-w-0 gap-2 p-4 text-sm">
                  <ItemCell name={r.staff} badge={<StatusBadge tone={r.revoked_at ? "locked" : !live ? "neutral" : r.valid_from > f.today ? "warning" : "success"}>{r.revoked_at ? "Dihentikan" : !live ? "Sudah lewat" : r.valid_from > f.today ? "Belum mulai" : "Berlaku"}</StatusBadge>}
                    code={`${r.paper_ref} · ${date(r.valid_from)} sampai ${date(r.valid_until)} · dari ${r.recorded_by}`} />
                  {r.revoke_reason && <p className={muted}>{`Alasan dihentikan: ${r.revoke_reason}`}</p>}
                  <a href={`/pembelian/aturan-obat/berkas/${r.id}`} className={`${factLink} justify-self-start`}>Unduh surat<span className="sr-only">{` ${r.staff}`}</span></a>
                  {live && d.p.role === "pharmacist" && !r.own && <DelegationRevoke ctx={d.ctx} id={r.id} staff={r.staff} />}
                </li>
              );
            })}
          </ul>
        )}
        {d.p.role === "pharmacist" && (!f.sipa ? <p className={muted}>Hanya Apoteker dengan SIPA yang masih berlaku di cabang ini yang dapat melimpahkan.</p>
          : x.candidates.length === 0 ? <p className={muted}>Belum ada petugas farmasi lain di cabang ini.</p>
          : <DelegationForm ctx={d.ctx} today={f.today} staff={x.candidates} count={x.rows.length} />)}
      </Section>
      </div>
    </>
  );
}

export default function AturanObatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
