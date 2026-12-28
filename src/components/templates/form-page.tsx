// The parts of a form or settings page, as Volum's settings and "add product" pages. No state and no "use client": a client form and a server
// page use the same parts. The page keeps its <form>, its action and its fields (ui/field.tsx).
import { cn } from "cn";
import { Children, useId } from "react";
import { FIELD_HINT } from "../ui/form-styles";
import s from "./form-page.module.css";
import { ROW, SHEET_PAIRS, SIDE_PAIRS } from "./tiers";

// The card fills the column it stands in; its fields use the room by standing beside each other, in reading order (form-page.module.css), so
// no field is drawn much longer than what is typed into it. A long text (textarea) and whatever is no field keep the whole row.
const Rows = ({ className, children }: { className?: string; children: React.ReactNode }) => <div className={cn(s.rows, className)}><div className={s.list}>{children}</div></div>;

/** One card of a form: title and muted line, then rows (label and help left, field right). `stacked`: fields under each other, for the two
 *  columns of FormColumns or a short form over the page. `foot`: a FormFoot inside the card. A wide card of rows draws them two beside each
 *  other; `split`: a long card whose rows go down the first column, then down the other. */
export function FormSection({ id, title, description, action, foot, stacked = false, split = false, children }: {
  id?: string; title: string; description?: React.ReactNode; action?: React.ReactNode; foot?: React.ReactNode; stacked?: boolean; split?: boolean; children: React.ReactNode;
}) {
  const uid = useId();
  const rows = split ? Children.toArray(children) : [];
  const half = Math.ceil(rows.length / 2);
  return (
    <section id={id} data-slot="form-section" aria-labelledby={uid} className={cn("min-w-0 scroll-mt-20 rounded-[var(--radius-group)] border border-border bg-card low:[&_[data-slot=table-box]]:rounded-none low:[&_[data-slot=table-box]]:border-x-0 low:[&_[data-slot=table-box]]:border-b-0", split && ROW)}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-3 p-[16px] min-[700px]:px-[24px] min-[700px]:py-[20px] low:px-[16px] low:py-3">
        <div className="grid min-w-0 flex-[1_1_16rem] gap-1">
          <h2 id={uid} className="m-0 text-base font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">{title}</h2>
          {description && <p className="m-0 max-w-[65ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">{description}</p>}
        </div>
        {action}
      </div>
      {stacked
        ? <div data-slot="form-stack" className={s.stack}><div className={s.fields}>{children}</div></div>
        : split ? (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] @t5/page:grid-cols-2">
            <Rows>{rows.slice(0, half)}</Rows>
            <Rows className="@t5/page:border-l @t5/page:border-border">{rows.slice(half)}</Rows>
          </div>
        ) : <Rows>{children}</Rows>}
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
export function FormFoot({ note, noteId, children }: { note?: React.ReactNode; noteId?: string; children: React.ReactNode }) {
  return (
    <div data-slot="form-foot" className="flex min-w-0 flex-wrap items-center justify-between gap-3 print:hidden">
      {note && <p id={noteId} className={cn(FIELD_HINT, "min-w-0 max-w-[65ch] flex-[1_1_14rem]")}>{note}</p>}
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2 max-[699px]:w-full max-[699px]:*:flex-auto">{children}</div>
    </div>
  );
}

// The foot after the columns, also in a wrapper of the page (a hairline, a SaveBar), is as wide as the main column.
const FOOT = "@t3/page:[&~:is([data-slot=form-foot],:has(>[data-slot=form-foot]))]:max-w-[calc((100%-16px)*2/3)]";

/** Two columns of cards from tier t3 of the page: the main fields left, what is short or optional right. On an upright tablet (t2) the side
 *  cards stand in pairs under the fields. A side without a field in it (a summary, what happens next, the rules) stays in view from t4 while
 *  the fields scroll (form-page.module.css). `record`: the page of a record whose actions are rows, not a form to fill in: from t5 its side
 *  cards stand in pairs. `sheet`: the main column is a sheet of A4 (PrintPreview), so the side comes beside it only where the paper keeps its
 *  whole width (t4); before that it stands under the sheet. */
export function FormColumns({ children, side, record = false, sheet = false }: { children: React.ReactNode; side: React.ReactNode; record?: boolean; sheet?: boolean }) {
  const column = "grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4";
  return (
    // The unnamed container stays for the fields inside, which count this width; the columns follow the page.
    <div data-slot="form-columns" className={cn("@container min-w-0", FOOT)}>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4", sheet ? "@t4/page:grid-cols-[minmax(0,1fr)_17em] @t5/page:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "@t3/page:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]", record && "@t5/page:grid-cols-[minmax(0,64em)_minmax(26em,1fr)]")}>
        <div data-slot="form-main" className={column}>{children}</div>
        <div data-slot="form-side" className={cn(column, s.side, sheet ? SHEET_PAIRS : SIDE_PAIRS, record && "@t5/page:items-start @t5/page:[&:has(>:nth-child(2))]:grid-cols-2")}>{side}</div>
      </div>
    </div>
  );
}

/** The side part of a short form: a few lines on what happens after saving or which rule holds, from what the page already knows. Give it to
 *  `side` of FormColumns (or of ListPage and SettingsFrame), so the form fills the frame without a longer field. */
export function FormGuide({ title, items }: { title: string; items: readonly React.ReactNode[] }) {
  return (
    <FormSection title={title} stacked>
      <ul className="m-0 grid min-w-0 list-none gap-3 p-0 text-sm text-foreground">
        {items.map((x, i) => (
          <li key={i} className="flex min-w-0 items-start gap-2.5">
            {/* a dot, not a tick: a tick reads as "already done" */}
            <span aria-hidden="true" className="mt-[0.45rem] size-1.5 shrink-0 rounded-full bg-primary" />
            <span className="min-w-0 max-w-[65ch] [overflow-wrap:anywhere]">{x}</span>
          </li>
        ))}
      </ul>
    </FormSection>
  );
}
