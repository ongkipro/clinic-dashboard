// Permintaan Klinis (UX-27, 17:153, 19:93, PR-45; T-056): the inbox of cards at the active branch. Segments
// Menunggu · Diputuskan. Each card: type, patient, requester, reason, item and price impact; plain Setujui / Tolak
// for an eligible decider (doctor or facility head, not the requester) outside the card link. A BC sees its own
// requests without doses. "Usul Permintaan" is the one prominent action. HYG-AUDIT-22: on Menunggu, the doctor and
// facility head also decide the Tukar Sesi Paket requests from Kasir (section above the clinical cards).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { loadList, SUBSTITUTION_DECIDERS } from "./data";
import { DecideForm, SubstitutionSection } from "./forms";
import { CONSENT_READERS, KIND_LABEL, PROPOSERS, roleLabel, rupiah, STATE, when } from "./labels";

export const metadata: Metadata = { title: "Permintaan Klinis — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const tab = q.status === "diputuskan" ? "decided" : "pending";
  const d = await loadList(tab);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Permintaan Klinis" state={{ kind: "permission", object: "permintaan klinis" }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title="Permintaan Klinis" state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
  const propose = PROPOSERS.has(d.role) ? { label: "Usul Permintaan", href: "/permintaan/baru" } : undefined;
  // A Tukar Sesi decider on Menunggu always gets the rows view, so the swap section (and its result message) stays mounted.
  const swaps = tab === "pending" && SUBSTITUTION_DECIDERS.has(d.role);
  return (
    <ListPage as="section" title="Permintaan Klinis" primaryAction={propose}
      filters={[{ label: "Menunggu", href: "/permintaan", active: tab === "pending" }, { label: "Diputuskan", href: "/permintaan?status=diputuskan", active: tab === "decided" }]}
      state={d.requests.length === 0 && !swaps ? { kind: "empty", message: tab === "pending" ? `Tidak ada permintaan yang menunggu keputusan di cabang ini.${propose ? " Usulkan tindakan tambahan atau perubahan rencana; dokter yang memutuskan." : ""}` : "Belum ada permintaan yang diputuskan dalam 7 hari terakhir." } : { kind: "rows" }}>
      {swaps && <SubstitutionSection ctx={d.ctx} rows={d.substitutions} />}
      {d.requests.length === 0 && <p className="m-0 text-sm text-muted-foreground">Tidak ada permintaan klinis yang menunggu keputusan di cabang ini.</p>}
      {d.requests.length > 0 && <ul aria-label="Permintaan" className="m-0 grid min-w-0 list-none gap-3 p-0">
        {d.requests.map((r) => {
          const st = STATE[r.state];
          return (
            <li key={r.id} className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
              <Link href={`/permintaan/${r.id}`} className="grid min-h-[var(--target)] min-w-0 gap-1 text-[var(--label)] no-underline">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-semibold">{KIND_LABEL[r.kind]}</span>
                  <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                </span>
                <span className="font-semibold [overflow-wrap:anywhere]">{`${r.patient_name} · ${r.patient_mrn}`}</span>
                <span className="text-sm [overflow-wrap:anywhere]">
                  {r.target_name ? `${r.target_name} × ${r.target_qty} → ` : ""}{`${r.item_name} × ${r.qty}`}
                  <span className="tabular-nums">{` · ${rupiah(r.price_impact)}`}</span>
                </span>
                <span className="text-xs text-[var(--label-2)] [overflow-wrap:anywhere]">
                  {`${r.requester_name} (${roleLabel(r.requested_as)}) · ${when(r.requested_at)}${r.full && r.reason ? ` · ${r.reason}` : ""}`}
                </span>
              </Link>
              {r.can_decide && r.visit_open && <DecideForm ctx={d.ctx} request={r.id} visit={r.visit_id} prominent={false} open label={`${KIND_LABEL[r.kind]} ${r.patient_name}`} consent={CONSENT_READERS.has(d.role)} />}
            </li>
          );
        })}
      </ul>}
    </ListPage>
  );
}

export default function PermintaanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
