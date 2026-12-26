// The words of the product (spec 10 glossary, P-13; ui-rebuild WORDS.md): no store word, no second word for a thing that has one, no
// em-dash in a sentence. Reads every text of src (strings, templates, JSX) from the syntax tree, so comments, codes and imports do not count.
import { readdirSync, readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";

// Left out: the development pages, and the menu search, which has to know the wrong words too.
const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !f.startsWith("app/(dev)") && f !== "components/shell/search.ts");

const INDONESIAN = /\b(yang|dan|atau|di|ke|dari|ini|itu|untuk|dengan|tidak|belum|sudah|bila|dulu|lagi|per|oleh|pada|cabang|pasien|klinik)\b/i;
type Text = { at: string; text: string };
function textsOf(name: string, source: string): Text[] {
  const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Text[] = [];
  const add = (n: ts.Node, raw: string) => {
    const text = raw.replace(/\s+/g, " ").trim();
    // A text starts with a capital or holds a common Indonesian word. The rest is a code, SQL or a message for the log.
    if (/^[A-Z][a-z]/.test(text) || INDONESIAN.test(text)) out.push({ at: `${name}:${tree.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, text });
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) || ts.isTypeNode(n)) return;
    if (ts.isJsxAttribute(n) && ["className", "href", "name", "id"].includes(n.name.getText())) return;
    if (ts.isNewExpression(n) && n.expression.getText() === "Error") return;
    if (ts.isJsxText(n)) add(n, n.text);
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) add(n, n.text);
    else if (ts.isTemplateExpression(n)) {
      add(n, n.head.text + n.templateSpans.map((s) => `{}${s.literal.text}`).join(""));
      n.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(tree);
  return out;
}

// word, what to say instead, texts where it is right
const FORBIDDEN: [RegExp, string, RegExp?][] = [
  [/\b(keranjang|checkout|pembeli)\b/i, "store word"],
  [/\bpengiriman\b/i, "kirim, kiriman or transfer data"],
  [/\bpesanan\b/i, "order pembelian, sesi", /surat pesanan/i], // the pharmacist's paper has this name in law
  [/\b(kadaluarsa|kadaluwarsa|kedaluarsa)\b/i, "kedaluwarsa"],
  [/\b(antrian|apotik|ijin|jadual|silahkan|resiko|merubah)\b/i, "antrean, apotek, izin, jadwal, silakan, risiko, mengubah"],
  [/\b(supplier|customer)\b/i, "pemasok, pasien"],
  [/\b(kamu|kalian)\b/i, "Anda"],
  [/\b(upload|download)\b/i, "unggah, unduh"],
  [/\bfile(nya)?\b/i, "berkas"],
  [/\b(sukses!|oops|ups,)/i, "say what is done"],
  [/\bgo-live\b/i, "klinik dibuka, mulai beroperasi"],
  [/\badmin vendor\b/i, "KlinikMu"],
  [/[a-z}] — [A-Za-z{]/, "full stop, comma, colon or ·"],
];

function wrong(name: string, source: string): string[] {
  return textsOf(name, source).flatMap(({ at, text }) => FORBIDDEN
    .filter(([word, , right]) => word.test(right ? text.replace(new RegExp(right, "gi"), "") : text))
    .map(([, say]) => `${at} "${text.slice(0, 90)}" -> ${say}`));
}

it("finds a forbidden word in a string, a template and JSX, and leaves codes and comments alone", () => {
  expect(wrong("a.tsx", 'const a = "Pesanan disimpan."; const b = `Kamu punya ${n} pasien`; const c = <p>Unggah — lalu simpan</p>;')).toHaveLength(3);
  expect(wrong("a.tsx", '// Pesanan pembeli\nconst a = "supplier"; const b = "Cetak Surat Pesanan"; const c = "—";')).toEqual([]);
});

it("no text of the interface uses a forbidden word", () => {
  expect(files.length).toBeGreaterThan(500);
  expect(files.flatMap((f) => wrong(f, readFileSync(`src/${f}`, "utf8")))).toEqual([]);
});
