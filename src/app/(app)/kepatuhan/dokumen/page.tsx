// Kepatuhan ▸ Dokumen Cabang (N07): per branch the standard certificate, the accreditation, the medical waste contract and the report of a
// change of doctor or responsible person, each with its file and date. A reminder only: nothing in the app waits for these papers.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { WorkRow } from "../../../../components/templates/rows";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { PAPER_KINDS, PAPERS } from "../../../../modules/compliance/paper-kinds";
import type { BranchPaper } from "../../../../modules/compliance/papers";
import { loadPapers, PAPER_READERS } from "./data";
import { day, paperStatus } from "./wording";

export const metadata: Metadata = { title: "Dokumen Cabang — Clinic Dashboard" };
const TITLE = "Dokumen Cabang";
const BACK = { label: "Kepatuhan & Pendapat Ahli", href: "/kepatuhan" };

const line = (p: BranchPaper) => [p.number && `Nomor ${p.number}`, p.issuer, `tanggal ${day(p.documentDate)}`].filter(Boolean).join(" · ");
const download = (p: BranchPaper, name: string) => (
  <a href={`/kepatuhan/dokumen/berkas/${p.id}`} className="inline-flex min-h-[var(--target)] items-center text-sm font-medium text-primary no-underline hover:underline">Unduh<span className="sr-only"> {name}</span></a>
);

async function Body() {
  const p = await loadPapers();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "dokumen cabang", roles: PAPER_READERS, role: p.role }} />;
  return (
    <ListPage as="section" title={TITLE} back={BACK} subtitle="Pengingat tanggal habis dokumen setiap cabang. Dokumen yang belum ada tidak menghentikan layanan."
      state={p.branches.length ? { kind: "rows" } : { kind: "empty", message: "Belum ada cabang." }}>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", p.branches.length > 1 ? "@t3/page:grid-cols-2" : "max-w-[calc(52em+50px)]")}>
      {p.branches.map((b) => {
        const older = p.papers.filter((x) => x.branchId === b.id && !x.current);
        return (
          <FormSection key={b.id} title={b.name} stacked>
            <RowList label={`Dokumen ${b.name}`}>
              {PAPER_KINDS.map((kind) => {
                const now = p.papers.find((x) => x.branchId === b.id && x.kind === kind && x.current);
                const s = paperStatus(now);
                const name = PAPERS[kind].label;
                return (
                  <WorkRow key={kind} name={name} badge={<StatusBadge tone={s.tone}>{s.label}</StatusBadge>} detail={now ? line(now) : PAPERS[kind].about}
                    more={now && download(now, `${name} ${b.name}`)}
                    next={p.canRecord && (
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/kepatuhan/dokumen/baru?cabang=${b.id}&jenis=${kind}`} className="no-underline">{now ? "Perbarui" : "Catat"}<span className="sr-only"> {name} {b.name}</span></Link>
                      </Button>
                    )}>
                    {now?.note && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{now.note}</p>}
                  </WorkRow>
                );
              })}
            </RowList>
            {older.length > 0 && (
              <Disclosure summary="Dokumen sebelumnya" count={older.length}>
                <RowList label={`Dokumen sebelumnya ${b.name}`}>
                  {older.map((x) => (
                    <WorkRow key={x.id} name={PAPERS[x.kind].label} detail={[line(x), x.validUntil && `berlaku sampai ${day(x.validUntil)}`].filter(Boolean).join(" · ")} more={download(x, `${PAPERS[x.kind].label} ${b.name} ${day(x.documentDate)}`)} />
                  ))}
                </RowList>
              </Disclosure>
            )}
          </FormSection>
        );
      })}
      </div>
    </ListPage>
  );
}

export default function DokumenCabangPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body />
      </Suspense>
    </main>
  );
}
