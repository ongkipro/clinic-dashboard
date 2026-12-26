// What happened to a refund or to the cancelling of a bill, step by step: when, by whom and in which role, and why (AU-money-10).
import { Circle, CircleCheck } from "lucide-react";
import type { Role } from "../../../auth/policy";
import { ROLE_LABEL } from "../../../components/shell/nav";
import type { By } from "../../../modules/cashier/kasir/kasir";
import { nameParts } from "./tutup/labels";

/** "Rina Wulandari, Kasir": the person and the role the step was done in. */
export const byWhom = (s: By | null | undefined) => (s ? `${nameParts(s.name)[0]}, ${ROLE_LABEL[s.role as Role] ?? s.role}` : null);
export type Step = { label: string; done: boolean; /** when, or what comes next */ note?: React.ReactNode; by?: By | null; reason?: string | null };
export function Steps({ items }: { items: readonly Step[] }) {
  return (
    <ol className="m-0 grid min-w-0 list-none gap-4 p-0">
      {items.map((x) => (
        <li key={x.label} className="flex min-w-0 items-start gap-3 text-sm">
          {x.done ? <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" /> : <Circle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
          <span className="grid min-w-0 gap-0.5">
            <span className={x.done ? "font-medium" : "text-muted-foreground"}>{x.label}{!x.done && <span className="sr-only">, belum</span>}</span>
            {x.by && <span className="text-sm [overflow-wrap:anywhere]">{byWhom(x.by)}</span>}
            {x.note && <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">{x.note}</span>}
            {x.reason && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{`Alasan: ${x.reason}`}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
