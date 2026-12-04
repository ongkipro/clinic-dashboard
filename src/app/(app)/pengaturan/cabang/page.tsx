// Cabang (UX-2, PR-2, T-036): the branches the role may open, with a badge while the licence data
// (SET-46) is incomplete; Owner and Admin Pusat add a branch here.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, Row, RowList } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type Branch, licenceComplete } from "../../../../modules/org/branches/branches";
import { loadBranches } from "./data";
import { NewBranchForm } from "./forms";
import { TZ_LABEL } from "./labels";

export const metadata: Metadata = { title: "Data Cabang — Clinic Dashboard" };

// What licenceComplete() still misses, named (the badge alone did not say what to fill).
const missing = (b: Branch) =>
  [!b.licenceNumber && "nomor izin", !b.nib && "NIB", !b.responsibleStaffId && "penanggung jawab", !b.satusehatOrgId && "ID SATUSEHAT"].filter(Boolean).join(", ");

async function Body() {
  const p = await loadBranches();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState object="data cabang" />;
  return (
    // "Data Cabang": the name SET-3 / SET-46 use for this page; "Cabang" is also the owner's branch-league tab.
    <ListPage title="Data Cabang" state={p.branches.length ? { kind: "rows" } : { kind: "empty", message: "Belum ada cabang yang dapat Anda buka." }}>
      <RowList label="Daftar cabang">
        {p.branches.map((b) => (
          <Row key={b.id} href={`/pengaturan/cabang/${b.id}`} title={b.name} subtitle={`${b.code} · ${TZ_LABEL[b.timezone]}${b.address ? ` · ${b.address}` : ""}`}>
            {!licenceComplete(b) && (
              <div className="relative z-10 grid justify-items-start gap-1">
                <StatusBadge tone="warning">Data izin belum lengkap</StatusBadge>
                <Link href={`/pengaturan/cabang/${b.id}#izin`} className="inline-flex min-h-[var(--target)] items-center text-xs font-semibold text-primary [overflow-wrap:anywhere]">
                  {`Lengkapi ${missing(b)} — wajib sebelum layanan klinis berjalan`}
                </Link>
              </div>
            )}
          </Row>
        ))}
      </RowList>
      {p.full && (
        // Done about once a year: closed by default, so the branches that need attention lead the page.
        <details className="group grid w-full max-w-3xl min-w-0 rounded-[var(--radius-group)] border border-border bg-card shadow-xs" open={p.branches.length === 0}>
          <summary className="flex min-h-[var(--target)] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-base font-semibold text-foreground">
            Tambah cabang
            <span aria-hidden="true" className="text-muted-foreground transition-transform group-open:rotate-90">›</span>
          </summary>
          <div className="border-t border-[var(--separator)] p-4 [border-top-width:0.5px]"><NewBranchForm ctx={p.ctx} /></div>
        </details>
      )}
    </ListPage>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<LoadingList label="Memuat cabang" />}>
      <Body />
    </Suspense>
  );
}
