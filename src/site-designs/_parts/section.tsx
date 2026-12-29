import type { ReactNode } from "react";
import type { BranchView, Link } from "../_contract";
import { TEXT_LINK, WRAP } from "./style";

export type SectionProps = {
  id: string;
  title: string;
  more?: Link | null;
  tone?: "plain" | "ground";
  children: ReactNode;
};

/** Page band with a full-width ground, WRAP measure, heading, and optional right-aligned link. */
export function Section({ id, title, more, tone = "plain", children }: SectionProps) {
  return (
    <section
      aria-labelledby={id}
      className={tone === "ground" ? "bg-[var(--site-ground)]" : "bg-white"}
    >
      <div className={`${WRAP} py-[calc(var(--site-gap)/2)]`}>
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 min-[700px]:mb-8">
          <h2 id={id}>{title}</h2>
          {more ? (
            <a href={more.href} className={`${TEXT_LINK} shrink-0`}>
              {more.label}
            </a>
          ) : null}
        </div>
        {children}
      </div>
    </section>
  );
}

const CRUMB = "inline-flex min-h-[44px] items-center text-[var(--label-2)] no-underline transition-colors hover:text-tint-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]";

/** The way back on a page about one thing. */
export function Trail({ trail, name }: { trail: Link[]; name?: string }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-3">
      <ol className="m-0 flex list-none flex-wrap items-center gap-x-2 p-0 text-[0.875rem] text-[var(--label-2)]">
        {trail.map((l) => <li key={l.href} className="flex items-center gap-2"><a href={l.href} className={CRUMB}>{l.label}</a><span aria-hidden="true">/</span></li>)}
        <li className="min-w-0"><span aria-current="page" className="font-medium text-[var(--label)] [overflow-wrap:anywhere]">{name}</span></li>
      </ol>
    </nav>
  );
}

/** The head of an inner page on the ground colour. */
export function PageHead({ trail, name, children }: { trail?: Link[]; name?: string; children: ReactNode }) {
  return (
    <div className="bg-[var(--site-ground)]">
      <div className={`${WRAP} ${trail ? "pt-4 pb-10 min-[700px]:pt-6 min-[700px]:pb-12" : "py-10 min-[700px]:py-12"}`}>
        {trail ? <Trail trail={trail} name={name} /> : null}
        {children}
      </div>
    </div>
  );
}
export const INTRO = "mt-3 max-w-[68ch] text-[1.0625rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]";

export type EmptyNoteProps = {
  children: ReactNode;
};

export function EmptyNote({ children }: EmptyNoteProps) {
  return (
    <p className="max-w-[68ch] text-[1rem] leading-relaxed text-[var(--label-2)]">{children}</p>
  );
}

export type FactListProps = {
  facts: { label: string; value: string }[];
  className?: string;
};

export function FactList({ facts, className }: FactListProps) {
  if (facts.length === 0) return null;
  return (
    <dl className={`grid gap-4 min-[700px]:grid-cols-2 ${className ?? ""}`}>
      {facts.map((fact) => (
        <div key={fact.label} className="min-w-0">
          <dt className="text-[0.875rem] font-medium text-[var(--label-2)]">{fact.label}</dt>
          <dd className="mt-1 text-[1rem] font-medium text-[var(--label)] [overflow-wrap:anywhere]">
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type PriceLineProps = {
  price: string;
  priced: boolean;
  className?: string;
};

export function PriceLine({ price, priced, className }: PriceLineProps) {
  return (
    <span
      className={`${
        priced ? "tabular-nums font-semibold text-[var(--label)]" : "text-[var(--label-2)]"
      } [overflow-wrap:anywhere] ${className ?? ""}`}
    >
      {price}
    </span>
  );
}

export type HowToBookProps = {
  steps: { title: string; text: string }[];
};

export function HowToBook({ steps }: HowToBookProps) {
  if (steps.length === 0) return null;
  return (
    <ol className="grid gap-8 min-[900px]:grid-cols-3 min-[900px]:gap-10">
      {steps.map((step, index) => (
        <li key={step.title} className="min-w-0">
          <span
            aria-hidden="true"
            className="tabular-nums block text-[2.25rem] font-light leading-none text-tint-ink/75"
          >
            {index + 1}
          </span>
          <h3 className="mt-3">{step.title}</h3>
          <p className="mt-2 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)]">
            {step.text}
          </p>
        </li>
      ))}
    </ol>
  );
}

export type OpenTodayProps = {
  text: string | null;
  className?: string;
};

export function OpenToday({ text, className }: OpenTodayProps) {
  if (!text) return null;
  return (
    <p className={`text-[0.9375rem] font-medium text-[var(--label)] ${className ?? ""}`}>
      {text}
    </p>
  );
}

export type WeekHoursProps = {
  branch: Pick<BranchView, "name" | "week" | "zone">;
  zone?: boolean; // false where the heading names the time zone
};

export function WeekHours({ branch, zone = true }: WeekHoursProps) {
  if (branch.week.length === 0) return null;
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full border-collapse text-left text-[0.9375rem]">
        <caption className={zone ? "pb-1.5 text-left text-[0.8125rem] font-medium text-[var(--label-2)]" : "sr-only"}>
          Jam buka<span className="sr-only"> {branch.name}</span> ({branch.zone})
        </caption>
        <tbody>
          {branch.week.map((row) => (
            <tr
              key={row.day}
              className={`border-b border-[var(--separator)] last:border-b-0 ${
                row.today ? "font-semibold text-[var(--label)]" : "text-[var(--label-2)]"
              }`}
            >
              <th scope="row" className={`py-2.5 pr-4 ${row.today ? "font-semibold" : "font-normal"}`}>
                {row.day}
                {row.today ? (
                  <span className="ml-2 inline-block whitespace-nowrap text-[0.8125rem] font-semibold text-tint-ink">
                    Hari ini
                  </span>
                ) : null}
              </th>
              <td className="tabular-nums py-2.5 text-right">{row.hours}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type ChangesProps = {
  branch: BranchView;
};

export function Changes({ branch }: ChangesProps) {
  if (branch.changes.length === 0) return null;
  return (
    <div className="rounded-[var(--site-r-card)] bg-[var(--warning-soft)] p-[min(1.25rem,4.5vw)] text-[var(--warning)]">
      <h3 className="text-[var(--warning)]">Penyesuaian Jadwal Operasional</h3>
      <ul className="mt-3 space-y-2 text-[0.9375rem] leading-relaxed">
        {branch.changes.map((item) => (
          <li key={`${item.day}-${item.text}`} className="min-w-0">
            <span className="block font-semibold">{item.day}</span>
            {item.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
