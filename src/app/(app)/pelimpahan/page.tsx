// Pelimpahan Tindakan (0231; RULES-BUILD P22, CLINICAL-31): the written delegations of the active branch per nurse and treatment type, the finished
// delegated treatments a doctor still has to confirm, and the rule for a missing paper. A nurse reads their own delegations.
import type { Metadata } from "next";
import { Printer } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell, PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { Button } from "../../../components/ui/button";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { CATEGORY_LABEL } from "../../../modules/catalog/service/labels";
import type { Delegation, ToConfirm } from "../../../modules/safety/delegation";
import { OUTCOME_LABEL } from "../ruang/labels";
import { loadDelegations } from "./data";
import { ConfirmForm, DelegationForm, HoldForm, RenewForm, RevokeForm } from "./forms";
import { date, STATE, when } from "./labels";

const TITLE = "Pelimpahan Tindakan";
export const metadata: Metadata = { title: "Pelimpahan Tindakan" };
const muted = "m-0 text-sm text-muted-foreground";

async function Body() {
  const d = await loadDelegations();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pelimpahan tindakan", page: "/pelimpahan", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const { o, ctx } = d;
  const badge = (x: Delegation) => <StatusBadge tone={STATE[x.state].tone}>{STATE[x.state].label}</StatusBadge>;
  const what = (x: Delegation) => `${x.staff_name}, ${CATEGORY_LABEL[x.category] ?? x.category}`;
  const span = (x: Delegation) => `${date(x.valid_from)} sampai ${date(x.valid_until)}`;
  // Perpanjang where the letter ends or ended, until a later one for the same staff and kind is recorded.
  const renewable = (x: Delegation) => (x.state === "ending" || x.state === "expired" || x.state === "doctor_left" || x.state === "doctor_unlicensed")
    && !!o.staff.find((s) => s.id === x.staff_id)?.categories.includes(x.category)
    && !o.delegations.some((y) => y.id !== x.id && y.staff_id === x.staff_id && y.category === x.category && (y.state === "valid" || y.state === "future" || y.valid_until > x.valid_until));
  const actions = (x: Delegation) => o.can_write && (
    <div className="flex min-w-0 flex-wrap items-center gap-2 in-[td]:justify-end @t4/page:in-[td]:flex-nowrap">
      {renewable(x) && <RenewForm ctx={ctx} o={o} x={x} name={what(x)} />}
      {x.state !== "revoked" && x.state !== "expired" && <RevokeForm ctx={ctx} id={x.id} name={what(x)} />}
    </div>
  );
  const result = (x: ToConfirm) => [OUTCOME_LABEL[x.outcome as keyof typeof OUTCOME_LABEL], x.stop_reason].filter(Boolean).join(": ");
  const confirm = (x: ToConfirm) => <ConfirmForm ctx={ctx} id={x.execution_id} name={`${x.treatment}, ${x.patient_name}`} href={`/ruang/${x.visit_id}`}
    facts={[["Pasien", `${x.patient_name}, ${x.patient_mrn}`], ["Tindakan", x.treatment], ["Pelaksana", x.performer_name], ["Selesai", when(x.finished_at)], ["Hasil", result(x)]]} />;
  const held = o.hold_from !== null;
  // What waits for a signature stands first and wide; with nothing waiting it is one line in the column at the right.
  const waiting = o.role === "doctor" && (
    <FormSection stacked title="Menunggu konfirmasi dokter" description="Tindakan yang selesai dengan supervisi dalam 30 hari terakhir. Baca hasilnya lalu konfirmasi.">
      {o.to_confirm.length === 0 ? <p className={muted}>Tidak ada tindakan yang menunggu konfirmasi.</p> : (
        <TableOrRows label="Tindakan yang menunggu konfirmasi" rows={o.to_confirm} rowKey={(x) => x.execution_id} columns={[
          { id: "pasien", label: "Pasien", cell: (x) => <ItemCell name={x.patient_name} code={x.patient_mrn} /> },
          { id: "tindakan", label: "Tindakan", cell: (x) => <ItemCell name={x.treatment} href={`/ruang/${x.visit_id}`} code={result(x)} badge={x.mine && <StatusBadge tone="neutral">Supervisi Anda</StatusBadge>} /> },
          { id: "pelaksana", label: "Pelaksana", cell: (x) => x.performer_name },
          { id: "selesai", label: "Selesai", cell: (x) => when(x.finished_at).split(/(?<=,) /).map((part) => <span key={part} className="inline-block whitespace-nowrap">{part}&nbsp;</span>) },
          { id: "aksi", label: "Aksi", numeric: true, cell: confirm },
        ]} row={(x) => <WorkRow key={x.execution_id} name={x.patient_name} href={`/ruang/${x.visit_id}`} badge={x.mine && <StatusBadge tone="neutral">Supervisi Anda</StatusBadge>} detail={`${x.treatment} oleh ${x.performer_name}, selesai ${when(x.finished_at)}. ${result(x)}`} more={confirm(x)} />} />
      )}
    </FormSection>
  );
  const rule = (
    <FormSection stacked title="Bila surat tidak ada" action={o.can_hold && <HoldForm ctx={ctx} today={o.today} from={o.hold_from} />}
      description={held ? `Mulai ${date(o.hold_from!)}, tindakan dengan supervisi menunggu sampai suratnya dicatat.` : "Ruang Tindakan memberi peringatan dan tindakan tetap bisa dimulai."}>
      <p className={muted}>{o.can_hold ? "Anda dapat mengubah aturan ini untuk cabang ini." : "Penanggung Jawab Klinik dapat mengubah aturan ini."}</p>
    </FormSection>
  );
  const none = o.to_confirm.length === 0;
  return (
    <ListPage as="section" title={TITLE} subtitle="Izin tertulis dokter bagi perawat atau terapis, per jenis tindakan."
      actionSlot={o.can_write && <div className="flex min-w-0 flex-wrap items-center gap-2"><Button asChild variant="outline"><Link href="/pelimpahan/penetapan" className="no-underline"><Printer aria-hidden="true" />Cetak Penetapan</Link></Button>{o.staff.some((s) => s.categories.length > 0) && <DelegationForm ctx={ctx} o={o} />}</div>} state={{ kind: "rows" }}
      side={o.can_write ? { from: "t5", below: true, content: <>{none && waiting}{rule}</> } : undefined}>
      {!(none && o.can_write) && waiting}
      <FormSection stacked title={o.can_write ? "Surat pelimpahan" : "Surat pelimpahan saya"}>
        {o.delegations.length === 0 ? <p className={muted}>{o.can_write ? "Belum ada surat pelimpahan yang dicatat di cabang ini." : "Belum ada surat pelimpahan untuk Anda di cabang ini. Minta dokter mencatatnya."}</p> : (
          <TableOrRows label="Surat pelimpahan" rows={o.delegations} rowKey={(x) => x.id} columns={[
            { id: "staf", label: "Staf", cell: (x) => <PersonCell name={x.staff_name} /> },
            { id: "jenis", label: "Jenis tindakan", cell: (x) => <ItemCell name={CATEGORY_LABEL[x.category] ?? x.category} code={`Surat ${x.paper_ref}`} /> },
            { id: "dokter", label: "Dokter", cell: (x) => x.doctor_name },
            { id: "berlaku", label: "Berlaku", cell: (x) => <><span className="whitespace-nowrap">{date(x.valid_from)}</span> <span className="whitespace-nowrap">{`sampai ${date(x.valid_until)}`}</span></> },
            { id: "status", label: "Status", cell: (x) => <span className="grid min-w-0 justify-items-start gap-1">{badge(x)}{x.revoke_reason && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{x.revoke_reason}</span>}</span> },
            ...(o.can_write ? [{ id: "aksi", label: "Aksi", numeric: true, cell: actions }] : []),
          ]} row={(x) => <WorkRow key={x.id} person name={x.staff_name} badge={badge(x)} detail={[CATEGORY_LABEL[x.category] ?? x.category, span(x), x.doctor_name, x.paper_ref, x.revoke_reason].filter(Boolean).join(" · ")} more={actions(x)} />} />
        )}
      </FormSection>
    </ListPage>
  );
}

export default function PelimpahanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} label="Memuat pelimpahan tindakan" /></>}><Body /></Suspense>
    </main>
  );
}
