// The button at the end of a row of the clinical worklists (Antrean Dokter, Pendampingan, Persetujuan Tindakan, Ruang Tindakan, Apotek): the useful
// next step as an outlined button (PLAN, one rule for all: a filled one only where one row is the thing to do now), or a quiet "Lihat" where there is only something to read. It opens the same page as the name, so a phone,
// where it would take a line of its own, leaves "Lihat" out.
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { Button } from "../../../components/ui/button";

export function RowLink({ href, step, name, className }: { href: string; step?: string; name: string; className?: string }) {
  const word = step ?? "Lihat";
  return (
    <Button asChild size="sm" variant={step ? "outline" : "ghost"} className={cn(step ? "min-[700px]:whitespace-nowrap" : "max-[699px]:hidden", className)}>
      {/* Not prefetched: opening a clinical record is written to the audit log. */}
      <Link href={href} prefetch={false} aria-label={`${word} ${name}`} className="no-underline">{word}{!step && <ChevronRight aria-hidden="true" className="text-muted-foreground" />}</Link>
    </Button>
  );
}
