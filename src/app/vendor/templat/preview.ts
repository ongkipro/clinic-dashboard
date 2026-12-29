// The document as a visitor reads it, filled in with made-up data, while it is still being typed. The rules are those of legal-templates.ts,
// which checks again on saving (that file cannot run in the browser; tests/vendor/template-preview.test.ts compares the two).
export type Sample = Record<string, string>;
/** How the plain text of a document looks where it is read: its own lines, in a box that scrolls. */
export const DOC_TEXT = "m-0 min-w-0 overflow-auto rounded-md border border-border bg-muted/40 px-3 py-2.5 text-[0.8125rem] whitespace-pre-wrap [overflow-wrap:anywhere]";

/** `wrong`: what the server will refuse, in words; the text shows such a part as it was typed. */
export function previewOf(body: string, sample: Sample): { text: string; wrong: string[] } {
  const wrong = new Set<string>();
  const text = body.replace(/\{\{([^{}]*)\}\}/g, (typed: string, token: string) => {
    if (Object.hasOwn(sample, token)) return sample[token];
    wrong.add(`Kode ${typed} tidak dikenal.`);
    return typed;
  });
  if (/[{}]/.test(body.replace(/\{\{[^{}]*\}\}/g, ""))) wrong.add("Ada kurung kurawal yang tidak lengkap. Kode ditulis di antara {{ dan }}.");
  if (/[<>]/.test(body)) wrong.add("Tanda < dan > tidak bisa dipakai.");
  return { text, wrong: [...wrong] };
}
