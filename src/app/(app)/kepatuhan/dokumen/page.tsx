// Kepatuhan ▸ Dokumen Cabang (N07): per branch the standard certificate, the accreditation, the medical waste contract and the report of a
// change of doctor or responsible person, each with its file and date; under them SOPs, contracts and other papers by their own name (0387).
// Above them what still has to be reported: a doctor who started or stopped, a new responsible person. A reminder only: nothing in the app waits for these papers.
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
import { FIXED_KINDS, OPEN_KINDS, PAPERS } from "../../../../modules/compliance/paper-kinds";
import type { BranchPaper } from "../../../../modules/compliance/papers";
import { loadPapers, PAPER_READERS } from "./data";
import { changeLine, day, isPast, paperName, paperStatus } from "./wording";

export const metadata: Metadata = { title: "Dokumen Cabang" };
const TITLE = "Dokumen Cabang";

const line = (p: BranchPaper) => [p.number && `Nomor ${p.number}`, p.issuer, `tanggal ${day(p.documentDate)}`].filter(Boolean).join(" · ");
const download = (p: BranchPaper, name: string) => (
  <a href={`/kepatuhan/dokumen/berkas/${p.id}`} className="inline-flex min-h-[var(--target)] items-center text-sm font-medium text-primary no-underline hover:underline">Unduh<span className="sr-only"> {name}</span></a>
);

async function Body() {
  const p = await loadPapers();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "dokumen cabang", roles: PAPER_READERS, role: p.role }} />;
  return (
    <ListPage as="section" title={TITLE} subtitle="Pengingat tanggal habis. Dokumen yang belum ada tidak menghentikan layanan."
      state={p.branches.length ? { kind: "rows" } : { kind: "empty", message: "Belum ada cabang." }}>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", p.branches.length > 1 && "@t3/page:grid-cols-2")}>
      {p.branches.map((b) => {
        const here = p.papers.filter((x) => x.branchId === b.id);
        const older = here.filter(isPast);
        const named = OPEN_KINDS.flatMap((k) => here.filter((x) => x.kind === k && !isPast(x)));
        const changes = p.changes.filter((c) => c.branchId === b.id);
        const report = `/kepatuhan/dokumen/baru?cabang=${b.id}&jenis=laporan_penanggung_jawab`;
        return (
          <FormSection key={b.id} title={b.name} stacked>
            {changes.length > 0 && (
              <section aria-label={`Perlu dilaporkan ${b.name}`} className="grid min-w-0 gap-2 rounded-lg border border-border bg-muted/35 p-4">
                <h3 className="m-0 text-sm font-semibold">Pergantian yang perlu dilaporkan</h3>
                <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">{changes.map((c) => <li key={c.id} className="[overflow-wrap:anywhere]">{changeLine(c)}</li>)}</ul>
                <p className="m-0 text-sm text-muted-foreground">Laporkan lewat OSS, aplikasi Kementerian Kesehatan, dan dinas kesehatan. Simpan buktinya di sini, lalu catatan ini hilang.</p>
                {p.canRecord && <div><Button asChild size="sm"><Link href={report} className="no-underline">Catat Bukti Lapor<span className="sr-only"> {b.name}</span></Link></Button></div>}
              </section>
            )}
            <RowList label={`Dokumen ${b.name}`}>
              {FIXED_KINDS.map((kind) => {
                const now = p.papers.find((x) => x.branchId === b.id && x.kind === kind && x.current);
                const s = paperStatus(now);
                const name = PAPERS[kind].label;
                return (
                  <WorkRow key={kind} name={name} badge={<StatusBadge tone={s.tone}>{s.label}</StatusBadge>} detail={now ? line(now) : PAPERS[kind].about}
                    more={now && download(now, `${name} ${b.name}`)}
                    next={p.canRecord && (
                      <Button asChild variant={s.tone === "success" ? "ghost" : "outline"} size="sm">
                        <Link href={`/kepatuhan/dokumen/baru?cabang=${b.id}&jenis=${kind}`} className="no-underline">{now ? "Perbarui" : "Catat"}<span className="sr-only"> {name} {b.name}</span></Link>
                      </Button>
                    )}>
                    {now?.note && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{now.note}</p>}
                  </WorkRow>
                );
              })}
              {named.map((x) => {
                const s = paperStatus(x);
                return (
                  <WorkRow key={x.id} name={paperName(x)} badge={<StatusBadge tone={s.tone}>{s.label}</StatusBadge>} detail={[PAPERS[x.kind].label, x.private && "hanya Owner dan Admin Pusat", line(x)].filter(Boolean).join(" · ")}
                    more={download(x, `${paperName(x)} ${b.name}`)}
                    next={p.canRecord && (
                      <Button asChild variant={s.tone === "success" ? "ghost" : "outline"} size="sm">
                        <Link href={`/kepatuhan/dokumen/baru?cabang=${b.id}&jenis=${x.kind}&ganti=${x.id}`} className="no-underline">Perbarui<span className="sr-only"> {paperName(x)} {b.name}</span></Link>
                      </Button>
                    )}>
                    {x.note && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{x.note}</p>}
                  </WorkRow>
                );
              })}
            </RowList>
            {p.canRecord && (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">Tambah:</span>
                {OPEN_KINDS.map((k) => (
                  <Button key={k} asChild variant="ghost" size="sm" className="text-primary"><Link href={`/kepatuhan/dokumen/baru?cabang=${b.id}&jenis=${k}`} className="no-underline">{PAPERS[k].label}<span className="sr-only"> {b.name}</span></Link></Button>
                ))}
              </div>
            )}
            {older.length > 0 && (
              <Disclosure summary="Dokumen sebelumnya" count={older.length}>
                <RowList label={`Dokumen sebelumnya ${b.name}`}>
                  {older.map((x) => (
                    <WorkRow key={x.id} name={paperName(x)} detail={[x.title && PAPERS[x.kind].label, line(x), x.validUntil && `berlaku sampai ${day(x.validUntil)}`].filter(Boolean).join(" · ")} more={download(x, `${paperName(x)} ${b.name} ${day(x.documentDate)}`)} />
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
