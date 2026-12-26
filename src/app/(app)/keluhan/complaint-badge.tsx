// The badge itself, for server lists and client forms; who it is for and where it comes from: open-mark.tsx.
import Link from "next/link";
import { StatusBadge } from "../../../components/ui/status-badge";

export function ComplaintBadge({ id, name }: { id: string | null; name: string }) {
  const badge = <StatusBadge tone="danger">Ada keluhan terbuka</StatusBadge>;
  // not prefetched: opening a clinical complaint is written to the audit log
  return id ? <Link href={`/keluhan/${id}`} prefetch={false} className="inline-flex min-h-[var(--target)] min-w-0 items-center no-underline underline-offset-2 hover:underline focus-visible:underline">{badge}<span className="sr-only">{` ${name}, buka keluhan`}</span></Link> : badge;
}
