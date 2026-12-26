// The line on Hari Ini while appointments of today or tomorrow stand on somebody or something that drops out (FF-2). Gone when they are settled.
import { TriangleAlert } from "lucide-react";
import Link from "next/link";

export function Down({ rows }: { rows: { name: string; count: number; href: string }[] }) {
  if (rows.length === 0) return null;
  return (
    <section aria-label="Janji terdampak" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-warning/30 bg-warning-soft/55 px-3 py-2 text-sm">
      <p className="m-0 flex min-w-0 items-center gap-2 font-medium"><TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-warning" />Berhalangan, janjinya perlu diurus</p>
      {rows.map((x) => <Link key={x.href} href={x.href} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">{`${x.name}: ${x.count} janji`}</Link>)}
    </section>
  );
}
