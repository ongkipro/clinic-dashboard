// A refused save names the appointments that clash (UX-33), each with a link to its own page (where Ubah Jadwal lives), after
// the refusal (FormNotice). Shared by Jadwal Staf and Tambah Libur (pengaturan/cabang).
import { cn } from "cn";
import Link from "next/link";
import { buttonVariants } from "../../../components/ui/button";
import type { Conflict } from "../../../modules/scheduling/appointments/conflicts";

export function Conflicts({ s }: { s: { error?: string; conflicts?: Conflict[] } }) {
  if (!s.error || !s.conflicts || s.conflicts.length === 0) return null;
  return (
    <ul aria-label="Janji yang bentrok" className="m-0 grid list-none gap-1 p-0">
      {s.conflicts.map((c) => (
        <li key={c.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground">
          <span className="tabular-nums">{`${c.day} · ${c.time}`}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{`${c.patient} · ${c.service} · ${c.staff}`}</span>
          <Link href={c.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Buka Janji<span className="sr-only">{` ${c.patient}`}</span></Link>
        </li>
      ))}
    </ul>
  );
}
