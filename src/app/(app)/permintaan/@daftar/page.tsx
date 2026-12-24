// The list of Permintaan Klinis (UX-27, 17:153, 19:93, PR-45; T-056), beside the open request from t4 (../layout.tsx): the inbox of the active
// branch. Segments Menunggu · Diputuskan. Each row: type, patient, requester, reason, item and price impact; Setujui / Tolak for an eligible
// decider (doctor or facility head, not the requester) outside the row's link, until the request itself stands beside the list with the same
// buttons. A BC sees its own requests without doses.
import { Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BeresScene } from "../../../../components/art/scenes";
import { PersonName } from "../../../../components/templates/person";
import { WorkRow } from "../../../../components/templates/rows";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadList } from "../data";
import { DecideForm } from "../forms";
import { RowLink } from "../../pemeriksaan/row-link";
import { NoBranch } from "../../ruang/no-branch";
import type { Role } from "../../../../auth/policy";
import { CONSENT_READERS, doseText, KIND_LABEL, PROPOSERS, READERS, roleLabel, rupiah, STATE, when } from "../labels";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const tab = q.status === "diputuskan" ? "decided" : "pending";
  const d = await loadList(tab);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Permintaan Klinis" state={{ kind: "permission", object: "permintaan klinis", page: "/permintaan", roles: [...READERS] as Role[], role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title="Permintaan Klinis" />;
  const propose = PROPOSERS.has(d.role) ? { label: "Usul Permintaan", href: "/permintaan/baru", icon: <Plus aria-hidden="true" /> } : undefined;
  const swaps = d.substitutions.length; // decided on the page beside or under the list (../page.tsx)
  const rows = (
    <RowList label="Permintaan">
      {d.requests.map((r) => (
        <WorkRow key={r.id} person name={r.patient_name} href={`/permintaan/${r.id}`} badge={<StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>}
          detail={`${KIND_LABEL[r.kind]} · ${r.patient_mrn}`} next={<RowLink href={`/permintaan/${r.id}`} name={`${KIND_LABEL[r.kind]} ${r.patient_name}`} className="@t4/page:hidden" />}>
          <p className="m-0 text-sm [overflow-wrap:anywhere]">
            {r.target_name ? `${r.target_name} × ${r.target_qty}${r.full ? doseText(r.target_dose_micro, r.target_dose_unit) : ""} → ` : ""}{`${r.item_name} × ${r.qty}${r.full ? doseText(r.dose_micro, r.dose_unit) : ""}`}
            <span className="tabular-nums">{` · ${rupiah(r.price_impact)}`}</span>
          </p>
          <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            <PersonName name={r.requester_name} role={roleLabel(r.requested_as)} />{` (${roleLabel(r.requested_as)}) · ${when(r.requested_at)}`}{r.full && r.reason && <span className="@t4/page:hidden">{` · ${r.reason}`}</span>}
          </p>
          {r.can_decide && r.visit_open && <div className="grid min-w-0 @t4/page:hidden"><DecideForm ctx={d.ctx} request={r.id} visit={r.visit_id} prominent={false} open label={`${KIND_LABEL[r.kind]} ${r.patient_name}`} consent={CONSENT_READERS.has(d.role)} /></div>}
        </WorkRow>
      ))}
    </RowList>
  );
  return (
    <ListPage pane as="section" title="Permintaan Klinis" primaryAction={propose} subtitle="Tindakan tambahan dan perubahan rencana yang perlu diputuskan dokter."
      tabsLabel="Permintaan" tabs={[{ label: "Menunggu", href: "/permintaan", active: tab === "pending" }, { label: "Diputuskan", href: "/permintaan?status=diputuskan", active: tab === "decided" }]}
      state={d.requests.length === 0 ? { kind: "empty", message: tab === "pending" ? `Tidak ada permintaan yang menunggu keputusan di cabang ini.${propose ? " Usulkan tindakan tambahan atau perubahan rencana; dokter yang memutuskan." : ""}` : "Belum ada permintaan yang diputuskan dalam 7 hari terakhir.", art: <BeresScene /> } : { kind: "rows" }}>
      {swaps > 0 && (
        <p className="m-0 text-sm text-muted-foreground @t4/page:hidden">
          {`${swaps} tukar sesi paket juga menunggu keputusan. `}<a href="#tukar-sesi" className="inline-flex min-h-[var(--target)] items-center font-medium text-foreground underline underline-offset-2">Lihat tukar sesi</a>
        </p>
      )}
      {rows}
    </ListPage>
  );
}

export default function DaftarPermintaan({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title="Permintaan Klinis" state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
