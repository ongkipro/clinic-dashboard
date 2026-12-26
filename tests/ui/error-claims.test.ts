// What an error page says (ui/states.tsx ErrorState). A page that was only opened says that it could not be loaded, nothing more. After a form was
// sent it adds that the change may be stored: when only the answer of a save is lost, the change stands (seen on Pasien, 24 Dec 2026).
import { readdirSync, readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SentNote } from "../../src/components/ui/sent-note";
import { ErrorState } from "../../src/components/ui/states";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), useSelectedLayoutSegments: () => [] }));

const ROOT = "src/app/(app)/";
const ALL = readdirSync("src/app", { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)(global-)?error\.tsx$/.test(f)).map((f) => `src/app/${f}`); // clinic, console, public pages, screens
const pages = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("error.tsx") && /(^|\/)error\.tsx$/.test(f));

describe("the error pages of the staff app", () => {
  it("none claims by itself that something was or was not stored; the shared part knows", () => {
    expect(pages.length).toBeGreaterThan(50);
    const text = (f: string) => readFileSync(ROOT + f, "utf8").replace(/^\/\/.*$/gm, "");
    expect(pages.filter((f) => /tersimpan|menyimpan|berubah|Perubahan|mengulang/.test(text(f)))).toEqual([]);
    expect(ALL.length).toBeGreaterThan(pages.length + 5);
    expect(ALL.filter((f) => /tersimpan|menyimpan|Perubahan|mengulang/.test(readFileSync(f, "utf8").replace(/^\/\/.*$/gm, "")))).toEqual([]);
    expect(pages.filter((f) => !/<(PageError|ErrorState|ReportError)\b/.test(text(f)))).toEqual([]);
  });
  it("a page that was only opened says only that it could not be loaded", () => {
    expect(renderToStaticMarkup(h(ErrorState, { message: "Stok belum bisa dimuat." }))).not.toContain("tersimpan");
  });
});

describe("after a form was sent", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.resetModules(); });
  const load = async () => {
    vi.resetModules(); // SentNote above has loaded it already, without a document
    let sent: (e: { target: unknown }) => void = () => {};
    class Form { constructor(private method?: string) {} getAttribute() { return this.method ?? null; } }
    vi.stubGlobal("HTMLFormElement", Form);
    vi.stubGlobal("document", { addEventListener: (_: string, f: typeof sent) => { sent = f; } });
    const m = await import("../../src/components/ui/just-sent");
    return { m, send: (method?: string) => sent({ target: new Form(method) }) };
  };
  it("a post form and a form of React count; a search, a filter and a press do not", async () => {
    const { m, send } = await load();
    expect(m.justSent()).toBe(false);
    send("get");
    send("GET");
    expect(m.justSent()).toBe(false);
    send();
    expect(m.justSent()).toBe(true);
  });
  it("it is forgotten after two minutes", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const { m, send } = await load();
    send("post");
    vi.advanceTimersByTime(119_000);
    expect(m.justSent()).toBe(true);
    vi.advanceTimersByTime(2_000);
    expect(m.justSent()).toBe(false);
  });
  it("the server never writes the line, so the first picture and the page are the same", () => {
    expect(renderToStaticMarkup(h(SentNote, { className: "x" }))).toBe("");
  });
});
