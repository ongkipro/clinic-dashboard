// "Daftar buka klinik" (N07): the numbered list of go-live.ts. Server component; nothing renders when no point is open.
import Link from "next/link";
import { FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { GoLiveRow } from "./go-live";

export function GoLiveCard({ rows }: { rows: readonly GoLiveRow[] }) {
  if (rows.length === 0) return null;
  const mine = rows.filter((r) => r.who === "Klinik").length;
  return (
    <FormSection stacked title="Daftar buka klinik"
      description={mine ? `${mine} dari ${rows.length} hal dikerjakan klinik. Mulai dari yang paling atas.` : `${rows.length} hal tersisa, semuanya dikerjakan KlinikMu.`}>
      <ol aria-label="Hal yang perlu selesai sebelum klinik buka" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
        {rows.map((r, n) => (
          <li key={r.key} data-go-live="" className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex min-w-0 flex-[1_1_16rem] items-start gap-3">
                <span aria-hidden="true" className="tabular w-5 shrink-0 text-sm font-medium text-muted-foreground">{n + 1}.</span>
                <div className="grid min-w-0 gap-0.5">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{r.title}</span>
                    <StatusBadge tone={r.who === "Klinik" ? "warning" : "neutral"}>{r.who === "Klinik" ? "Klinik" : "KlinikMu"}</StatusBadge>
                  </span>
                  <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{r.note}</span>
                </div>
              </div>
              {r.href && (
                <Button asChild variant="outline" size="sm" className="ml-auto">
                  <Link href={r.href} className="no-underline">{r.who === "Klinik" ? "Kerjakan" : "Lihat"}<span className="sr-only"> {r.title}</span></Link>
                </Button>
              )}
            </div>
            {r.items.length > 0 && (
              <ul aria-label={`Yang masih kurang: ${r.title}`} className="m-0 ml-8 grid min-w-0 list-disc gap-0.5 pl-4 text-sm">
                {r.items.map((i) => (
                  <li key={i.key} className="min-w-0 [overflow-wrap:anywhere]">
                    {i.href ? <Link href={i.href} className="inline-flex min-h-[var(--target)] items-center text-primary no-underline hover:underline">{i.text}</Link> : <span className="inline-flex min-h-[var(--target)] items-center">{i.text}</span>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      <p className="m-0 text-sm text-muted-foreground">Punya data pasien dari sistem lama? Masukkan lewat <Link href="/pasien/impor" className="text-primary no-underline hover:underline">Impor Pasien</Link> sebelum klinik dibuka.</p>
    </FormSection>
  );
}
