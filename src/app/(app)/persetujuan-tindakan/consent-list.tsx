// The signed consents and refusals of one visit as links to their document. Not prefetched: opening one is written to the audit log.
import Link from "next/link";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { VisitConsent } from "../../../modules/clinical/consent/refusal";
import { documentState } from "./labels";

const when = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
export function ConsentList({ items }: { items: VisitConsent[] }) {
  return (
    <ul className="m-0 grid min-w-0 list-none gap-2 p-0" aria-label="Persetujuan dan penolakan kunjungan ini">
      {items.map((k) => {
        const st = documentState(k);
        return (
          <li key={k.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2 first:border-t-0 first:pt-0">
            <Link href={`/persetujuan-tindakan/dokumen/${k.id}`} prefetch={false} className="min-w-0 font-medium text-primary underline-offset-4 [overflow-wrap:anywhere]">{`${k.refusal ? "Penolakan" : "Persetujuan"} ${k.title ?? "tindakan"}, versi ${k.version}`}</Link>
            <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
            <span className="text-sm text-muted-foreground">{when(k.captured_at)}</span>
          </li>
        );
      })}
    </ul>
  );
}
