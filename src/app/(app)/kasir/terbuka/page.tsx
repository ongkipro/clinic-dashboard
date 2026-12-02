// Kasir ▸ Tagihan Terbuka (19:113): issued tagihan still owing (belum dibayar, sebagian), oldest first.
import type { Metadata } from "next";
import { Suspense } from "react";
import { ListPage, Row, RowList } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadQueue } from "../data";
import { BranchChips, Main, NotOkState, wide } from "../frame";
import { patientLabel, payState, rp, SEGMENTS, when } from "../labels";

export const metadata: Metadata = { title: "Tagihan Terbuka — Kasir — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadQueue(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Tagihan Terbuka" />;
  const q = d.q;
  const keep = wide(d.role) ? `?cabang=${q.branch.id}` : "";
  return (
    <ListPage as="section" title={`Tagihan Terbuka · ${q.branch.name}`} filters={SEGMENTS("terbuka", d.role, keep)} state={{ kind: "rows" }}>
      {wide(d.role) && <BranchChips path="/kasir/terbuka" branches={d.branches} active={q.branch.id} />}
      {q.open.length === 0 ? (
        <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">
          Tidak ada tagihan yang belum lunas.
        </p>
      ) : (
        <RowList label="Tagihan terbuka">
          {q.open.map((r) => {
            const st = payState(r.total, r.outstanding, r.state);
            return (
              <Row key={r.id} href={`/kasir/${r.id}`} title={patientLabel(r.patient)}
                subtitle={[r.number, r.issued_at && `terbit ${when(r.issued_at)}`, r.void_pending && "void diajukan"].filter(Boolean).join(" · ")}
                trailing={
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-sm font-semibold tabular-nums">{`Sisa ${rp(r.outstanding)}`}</span>
                    <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                  </span>
                } />
            );
          })}
        </RowList>
      )}
    </ListPage>
  );
}

export default function TerbukaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
