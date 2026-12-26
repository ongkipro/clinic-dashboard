// The stored Penanggung Jawab Klinik no longer fits (N07): kept as it is, and said to who can change it.
import { TriangleAlert } from "lucide-react";
import Link from "next/link";

export function ResponsibleNote({ name, href }: { name: string | null; href: string | null }) {
  return (
    <div role="note" className="flex min-w-0 items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft/55 px-3 py-2 text-sm">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-1">
        <p className="m-0 min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">
          <span className="font-semibold text-[var(--warning)]">Penanggung jawab perlu diganti</span>
          {`. ${name ?? "Staf yang tercatat"} bukan staf aktif dengan peran Penanggung Jawab Klinik di cabang ini.`}
        </p>
        {href && <Link href={href} className="-my-2 inline-flex min-h-[var(--target)] items-center py-2 font-semibold text-primary hover:underline">Ganti di bagian Izin</Link>}
      </div>
    </div>
  );
}
