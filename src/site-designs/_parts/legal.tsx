// A policy of the clinic as published (PR-64, UX-51): set for reading, never changed. A line "3. Harga" of the text is shown as a heading; from six of
// them on there is a list of contents.
import type { ReactNode } from "react";
import { formatPhone } from "../../lib/phone";
import { DEFAULT_LEGAL_TEMPLATES } from "../../modules/public-site/legal-templates";
import type { LegalTemplateKind } from "../../modules/public-site";
import { TEXT_LINK, WRAP } from "./style";

const DATE = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "Asia/Jakarta" });
const HEADING = /^(\d{1,2})\. (.{2,80})$/;

type Part = { no: string | null; line: string | null; text: string };
/** The text cut at its numbered headings; put together again it is the same text. */
export function legalParts(text: string): Part[] {
  const parts: Part[] = [{ no: null, line: null, text: "" }];
  let first = true;
  let blank = true; // a heading stands at the start or after an empty line; "3. ..." inside a list is text
  for (const line of text.split("\n")) {
    const m = blank ? HEADING.exec(line) : null;
    if (m && !/[.;:,]$/.test(line)) parts.push({ no: m[1], line, text: "" });
    else parts[parts.length - 1].text += (first ? "" : "\n") + line;
    first = false;
    blank = line.trim() === "";
  }
  return parts.filter((p) => p.line !== null || p.text.trim() !== "");
}

/** Lines that start with "- " in a row are a list; everything else stays as it was typed. */
export function legalBlocks(text: string): { list: boolean; lines: string[] }[] {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const list = line.startsWith("- ");
    const last = blocks.at(-1);
    if (last?.list === list) last.lines.push(line);
    else blocks.push({ list, lines: [line] });
  }
  return blocks;
}

const withPhones = (text: string): ReactNode =>
  text.split(/(\+62\d{8,12})(?!\d)/).map((part, i, all) =>
    // "lewat WhatsApp +62..." opens the chat; any other number is dialled
    i % 2 === 1 ? <a key={i} {...(/WhatsApp\s$/.test(all[i - 1]) ? { href: `https://wa.me/${part.slice(1)}`, target: "_blank", rel: "noopener noreferrer" } : { href: `tel:${part}` })} className="whitespace-nowrap font-medium text-tint-ink underline underline-offset-4">{formatPhone(part)}</a> : part);

export function LegalText({ title, kind, brand, page, builtAt }: { title: string; kind: LegalTemplateKind; brand: string; page: { body: string; version: number }; builtAt: string }) {
  const own = DEFAULT_LEGAL_TEMPLATES[kind].split("\n", 1)[0].replaceAll("{{klinik.nama}}", brand); // our template repeats the title in its first line
  const parts = legalParts(page.body.startsWith(`${own}\n`) ? page.body.slice(own.length).trimStart() : page.body);
  const headings = parts.filter((p) => p.line !== null);
  const contents = headings.length >= 6;
  return (
    <article className={`${WRAP} py-10 min-[900px]:py-16`}>
      <h1 className="text-[length:var(--site-h2)]">{title}</h1>
      {/* the text is frozen in the published site version, so its date is the date that version went live (q-privacy-1) */}
      <p className="m-0 mt-3 text-[0.9375rem] text-[var(--label-2)]">{`Versi ${page.version}, berlaku sejak ${DATE.format(new Date(builtAt))}`}</p>
      <div className={contents ? "mt-8 grid gap-10 min-[1000px]:grid-cols-[minmax(0,68ch)_minmax(0,1fr)] min-[1000px]:gap-16" : "mt-8"}>
        {contents && (
          <nav aria-label="Daftar isi" className="min-w-0 min-[1000px]:sticky min-[1000px]:top-28 min-[1000px]:order-2 min-[1000px]:self-start">
            <ol className="m-0 list-none border-l border-[var(--separator)] p-0">
              {headings.map((p) => <li key={p.no}><a href={`#bagian-${p.no}`} className={`${TEXT_LINK} pl-4 text-[0.9375rem] !font-medium`}>{p.line}</a></li>)}
            </ol>
          </nav>
        )}
        <div className="grid min-w-0 max-w-[68ch] gap-8 text-[1.0625rem] leading-[1.7]">
          {parts.map((p, i) => (
            <section key={i} id={p.no ? `bagian-${p.no}` : undefined} className="min-w-0 scroll-mt-28">
              {p.line && <h2 className="mb-2 text-[length:var(--site-h3)]">{p.line}</h2>}
              {legalBlocks(p.text.trim()).map((b, j) => b.list
                ? <ul key={j} className="m-0 my-2 grid list-disc gap-1.5 pl-5 marker:text-[var(--label-2)] [overflow-wrap:anywhere]">{b.lines.map((l, n) => <li key={n}>{withPhones(l.slice(2))}</li>)}</ul>
                : <div key={j} className="whitespace-pre-line [overflow-wrap:anywhere]">{withPhones(b.lines.join("\n").replace(/^\n|\n$/g, ""))}</div>)}
            </section>
          ))}
        </div>
      </div>
    </article>
  );
}
