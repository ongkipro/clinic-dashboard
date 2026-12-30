// The line on Hari Ini while appointments of today or tomorrow stand on somebody or something that drops out (FF-2). Gone when they are settled.
import Link from "next/link";
import { Notice } from "../../../../components/ui/notice";

export function Down({ rows }: { rows: { name: string; count: number; href: string }[] }) {
  if (rows.length === 0) return null;
  return (
    <Notice tone="todo" role="region" aria-label="Janji terdampak">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 font-normal text-foreground">
        <p className="m-0 min-w-0 font-medium">Berhalangan, janjinya perlu diurus</p>
        {rows.map((x) => <Link key={x.href} href={x.href} className="inline-flex min-h-[var(--target)] items-center font-medium text-primary underline-offset-2 hover:underline">{`${x.name}: ${x.count} janji`}</Link>)}
      </div>
    </Notice>
  );
}
