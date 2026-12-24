// The parts of a form or settings page, as Volum's settings and "add product" pages. No state and no "use client": a client form and a server
// page use the same parts. The page keeps its <form>, its action and its fields (ui/field.tsx).
import { cn } from "cn";
import { Children, useId } from "react";
import { FIELD_HINT } from "../ui/form-styles";
import s from "./form-page.module.css";
import { ROW, SIDE_PAIRS } from "./tiers";

/** One card of a form: title and muted line, then rows (label and help left, field right). `stacked`: fields under each other, for the two
 *  columns of FormColumns. `foot`: a FormFoot inside the card. A card of rows ends at 64em, so a value and its button stay near the name;
 *  `split`: a long card over the whole row of a wide page instead, its rows in two columns (first one column, then the other). */
export function FormSection({ id, title, description, action, foot, stacked = false, split = false, children }: {
  id?: string; title: string; description?: React.ReactNode; action?: React.ReactNode; foot?: React.ReactNode; stacked?: boolean; split?: boolean; children: React.ReactNode;
}) {
  const uid = useId();
  const rows = split ? Children.toArray(children) : [];
  const half = Math.ceil(rows.length / 2);
  return (
    <section id={id} data-slot="form-section" aria-labelledby={uid} className={cn("min-w-0 scroll-mt-20 rounded-[var(--radius-group)] border border-border bg-card", !stacked && !split && "@t5/page:not-in-data-[slot=card-pairs]:max-w-[64em]", split && ROW)}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-3 p-[16px] min-[700px]:px-[24px] min-[700px]:py-[20px]">
        <div className="grid min-w-0 flex-[1_1_16rem] gap-1">
          <h2 id={uid} className="m-0 text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{title}</h2>
          {description && <p className="m-0 max-w-[65ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p>}
        </div>
        {action}
      </div>
      {stacked
        ? <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 px-[16px] pb-[16px] min-[700px]:px-[24px] min-[700px]:pb-[24px]">{children}</div>
        : split ? (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] @t5/page:grid-cols-2">
            <div className={s.rows}>{rows.slice(0, half)}</div>
            <div className={cn(s.rows, "@t5/page:border-l @t5/page:border-border")}>{rows.slice(half)}</div>
          </div>
        ) : <div className={s.rows}>{children}</div>}
      {foot && <div className="rounded-b-[inherit] border-t border-border bg-muted/35 px-[16px] py-3.5 min-[700px]:px-[24px]">{foot}</div>}
    </section>
  );
}

/** A row that is not a <Field>: a value with "Ubah", a switch, a group of boxes. A <Field> needs none: it is a row by itself. */
export function FormRow({ label, help, htmlFor, children }: { label: string; help?: React.ReactNode; htmlFor?: string; children: React.ReactNode }) {
  const name = "text-sm font-medium text-foreground [overflow-wrap:anywhere]";
  return (
    <div className={s.row}>
      <div className="grid min-w-0 content-start gap-1">
        {htmlFor ? <label htmlFor={htmlFor} className={name}>{label}</label> : <span className={name}>{label}</span>}
        {help && <p className={FIELD_HINT}>{help}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The end of a form: a muted note at the left, the buttons at the right (Batal first, the main one last). In the flow of the page, so it
 *  never covers a field. After FormColumns it ends the main column: the save button stands under the fields, not under the side cards. */
export function FormFoot({ note, children }: { note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div data-slot="form-foot" className="flex min-w-0 flex-wrap items-center justify-between gap-3 print:hidden">
      {note && <p className={cn(FIELD_HINT, "min-w-0 max-w-[65ch] flex-[1_1_14rem]")}>{note}</p>}
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 max-[699px]:w-full max-[699px]:*:flex-auto">{children}</div>
    </div>
  );
}

// The foot after the columns, also in a wrapper of the page (a hairline, a SaveBar), is as wide as the main column.
const FOOT = "@t3/page:[&~:is([data-slot=form-foot],:has(>[data-slot=form-foot]))]:max-w-[calc((100%-16px)*2/3)] @t5/page:[&~:is([data-slot=form-foot],:has(>[data-slot=form-foot]))]:max-w-[56em]";

/** Two columns of cards from tier t3 of the page: the main fields left, what is short or optional right. On an upright tablet (t2) the side
 *  cards stand in pairs under the fields. From t5 the columns stop growing: a wider screen never draws a longer field.
 *  `record`: the page of a record whose actions are rows, not a form to fill in. From t5 its side cards stand in pairs and take the rest. */
export function FormColumns({ children, side, record = false }: { children: React.ReactNode; side: React.ReactNode; record?: boolean }) {
  const column = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4";
  return (
    // The unnamed container stays for the fields inside, which count this width; the columns follow the page.
    <div data-slot="form-columns" data-fills={record ? "" : undefined} className={cn("@container min-w-0", FOOT)}>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t3/page:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]", record ? "@t5/page:grid-cols-[minmax(0,64em)_minmax(26em,1fr)]" : "@t5/page:grid-cols-[minmax(0,56em)_26em]")}>
        <div className={column}>{children}</div>
        <div className={cn(column, SIDE_PAIRS, record && "@t5/page:items-start @t5/page:[&:has(>:nth-child(2))]:grid-cols-2")}>{side}</div>
      </div>
    </div>
  );
}
