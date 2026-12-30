// The stored Penanggung Jawab Klinik no longer fits (N07): kept as it is, and said to who can change it.
import Link from "next/link";
import { Notice } from "../../../../../components/ui/notice";

export function ResponsibleNote({ name, href }: { name: string | null; href: string | null }) {
  return (
    <Notice tone="todo">
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-1 font-normal text-foreground">
        <p className="m-0 min-w-0 flex-[1_1_16rem] [overflow-wrap:anywhere]">
          <span className="font-semibold">Penanggung jawab perlu diganti</span>
          {`. ${name ?? "Staf yang tercatat"} bukan staf aktif dengan peran Penanggung Jawab Klinik di cabang ini.`}
        </p>
        {href && <Link href={href} className="-my-2 inline-flex min-h-[var(--target)] items-center py-2 font-semibold text-primary hover:underline">Ganti di bagian Izin</Link>}
      </div>
    </Notice>
  );
}
