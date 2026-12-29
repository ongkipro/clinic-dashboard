// The one way to draw a page of a clinic's public site: its custom design if it has one that works, else the default (CLINIC-SITE.md 6.3).
// A component that throws while React streams cannot be caught by its caller. So a custom page is worked out here, before React sees it: every plain
// function component is called inside `try`. A throw, a promise, a page that is not there, another contract number or a page that leaves out something
// patients must see gives the default page and one log line (design, page, reason; never content).
import { cloneElement, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { CONTRACT, type Design, type PageId, type PageModel, type PageOf } from "./_contract";
import { type CustomDesign, customDesign } from "./_registry";
import { defaultDesign } from "./default";

export type DesignChoice = { key: string; contract: number } | null;
export type Drawn = { node: ReactNode; custom: boolean; reason: string | null };

const CLIENT = Symbol.for("react.client.reference");
const isThenable = (v: unknown) => typeof (v as { then?: unknown } | null)?.then === "function";

/** The same tree with every plain function component replaced by what it returns. Client components and HTML elements stay; keys stay. */
export function workOut(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return createElement(Fragment, null, ...node.map(workOut)); // spread: React asks a key of every element of a list it gets as an array
  if (isThenable(node)) throw new Error("async");
  if (!isValidElement(node)) {
    if (node !== null && typeof node === "object") throw new Error("not_drawable");
    return node;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  const type = el.type as unknown;
  if (typeof type === "function" && (type as { $$typeof?: symbol }).$$typeof !== CLIENT) {
    const out = workOut((type as (props: unknown) => ReactNode)(el.props));
    return el.key === null ? out : <Fragment key={el.key}>{out}</Fragment>;
  }
  // memo, forwardRef and lazy are drawn by React later, where nothing can catch them.
  if (typeof type === "object" && type !== null && (type as { $$typeof?: symbol }).$$typeof !== CLIENT) throw new Error("not_drawable");
  // Elements handed over in other props of a client component are worked out too. Children are spread, as they were written: React asks a key only of lists.
  const props: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(el.props)) {
    if (name === "children") continue;
    if (isValidElement(value)) props[name] = workOut(value);
    else if (Array.isArray(value) && value.some((v) => isValidElement(v))) props[name] = value.map((v) => (isValidElement(v) ? workOut(v) : v));
  }
  const children = el.props.children as ReactNode;
  if (children === undefined) return cloneElement(el, props);
  return Array.isArray(children) ? cloneElement(el, props, ...children.map(workOut)) : cloneElement(el, props, workOut(children));
}

type Seen = { text: string; hrefs: Set<string>; h1: number };
function look(node: ReactNode, seen: Seen): Seen {
  if (Array.isArray(node)) node.forEach((n) => look(n, seen));
  else if (typeof node === "string" || typeof node === "number") seen.text += node;
  else if (isValidElement(node)) {
    const p = node.props as { href?: unknown; children?: ReactNode; hidden?: boolean };
    if (p.hidden) return seen;
    if (typeof p.href === "string") seen.hrefs.add(p.href);
    if (node.type === "h1") seen.h1 += 1;
    if (typeof node.type === "string") seen.text += " ";
    look(p.children, seen);
  }
  return seen;
}
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** What a design left out although patients must see it; null when all is there. */
export function leftOut(model: PageModel, tree: ReactNode): string | null {
  const seen = look(tree, { text: "", hrefs: new Set(), h1: 0 });
  const text = flat(seen.text);
  const says = (s: string | null | undefined) => !s || text.includes(flat(s));
  if (seen.h1 !== 1) return "h1";
  if (!says(model.site.brand)) return "brand";
  if (!model.site.legal.every((l) => seen.hrefs.has(l.href))) return "legal";
  if (model.site.book && !seen.hrefs.has(model.site.book)) return "book";
  if (!model.site.book && model.site.whatsapp && !seen.hrefs.has(model.site.whatsapp.href)) return "whatsapp"; // then it is the main button
  if (model.page === "treatment") {
    if (!says(model.treatment.price)) return "price";
    if (!says(model.caution)) return "caution";
    if (!says(model.result)) return "result";
    if (model.book && !seen.hrefs.has(model.book)) return "book";
  }
  if (model.page === "home" && !model.treatments.every((t) => says(t.price))) return "price";
  if (model.page === "treatments" && !model.groups.every((g) => g.items.every((t) => says(t.price)))) return "price";
  if ("priceNote" in model && !says(model.priceNote)) return "price_note";
  return null;
}

const themed = (design: CustomDesign, node: ReactNode) => (design.theme ? <div className={`${design.theme} flex flex-1 flex-col`}>{node}</div> : node);

/** A custom page ready for React, or the reason why the default is drawn. `design` is given by tests; the site asks the registry. */
export function drawPage<K extends PageId>(model: PageOf<K>, choice: DesignChoice, design: CustomDesign | undefined = choice ? customDesign(choice.key) : undefined): Drawn {
  const page = model.page as K;
  const standard = (reason: string | null): Drawn => ({ node: (defaultDesign as Design)[page](model), custom: false, reason });
  if (!choice) return standard(null);
  if (!design) return standard("unknown_design");
  if (design.contract !== CONTRACT || choice.contract !== CONTRACT) return standard("other_contract");
  const draw = design.pages[page];
  if (!draw) return { ...standard(null), node: themed(design, standard(null).node) }; // the design leaves this page to the default, in its own colours
  try {
    const node = workOut(draw(model));
    const missing = leftOut(model, node);
    return missing ? standard(`left_out_${missing}`) : { node: themed(design, node), custom: true, reason: null };
  } catch (e) {
    return standard(e instanceof Error ? (e.message === "async" || e.message === "not_drawable" ? e.message : e.name) : "unknown");
  }
}

export function renderSitePage<K extends PageId>(model: PageOf<K>, choice: DesignChoice = null): ReactNode {
  const drawn = drawPage(model, choice);
  if (drawn.reason) console.error("site-designs: the default is drawn", { design: choice?.key, page: model.page, reason: drawn.reason });
  return drawn.node;
}
