// HYG-AUDIT-105 (SEC-7): how every <form> in src submits before React hydrates. Until then the browser runs the form's own
// method, and a form without one is a GET: an early click, a password manager's auto-submit or a slow network puts every named
// field in the address (the password and the 2FA code of the sign-in forms, an email or a reason on the vendor console), and
// from there in the browser history and a proxy's access log. So every form is one of:
// - method="post";
// - action={fn}, a function by its type: React renders a Server Action as a POST, and a client function as a javascript: URL
//   with a listener that replays the submit after hydration;
// - method="get" and listed in GET_FORMS with its field names: filters and selections only. A password, a code, an email, or a
//   patient's name, No. RM or phone must not go there (PR-76: a patient query travels in the body). ListPage's search is
//   such a GET: LIST_SEARCHES names every caller and what its text is (HYG-AUDIT-106).
// A bare form, a string `action` without a method (action="/masuk" is a GET), a function `action` not written exactly `action`
// (React drops `ACTION={fn}`, and the form is bare), a spread, any other method value, `formMethod`, a string `formAction`, a
// form's `method` or `action` or a button's `formAction` written twice (attribute names in any case: which one counts depends on
// how React writes the pair), and a JavaScript file under src (the compiler does not type-check it, so its types prove nothing)
// fail. The types come from the TypeScript checker: `action={x}` reads the same for a URL and a function.
// A form's fields are every `name` written on a tag inside it (written twice: `{name,name}`), plus `<Tag>` for a component
// without one (it may render a named field: FormDateRangePicker sends dari and sampai), `{...}` for a spread on a tag inside it
// and `{html}` for raw HTML (dangerouslySetInnerHTML), so such a change to a GET form changes its list. A tag named form, or
// whose type can be the string "form" (the literal, a union or an intersection holding it, any string type, `any`, or a type
// parameter whose constraint can be), in any case (HTML lowercases tag names), counts as a form. The installed packages whose
// components render a <form> are next (next/form) and radix-ui (its Form, from @radix-ui/react-form, and the Primitive of
// radix-ui/internal and @radix-ui/react-primitive, which renders any element): no file under src the compiler can read (every
// .ts, .tsx, .mts, .cts, .js, .jsx, .mjs and .cjs file, a dot-directory such as app/.well-known, a .min.js and a linked file or
// directory included) may import, re-export, import() or require() a module that resolves to one of their form files (judged by
// the file the compiler resolves, by its name when it does not resolve), nor radix-ui's Form or all of radix-ui: a form there
// hides its method (next/form drops it for a string action). Every `form="…"` attribute is listed.
// Not claimed: a form built or changed outside JSX (`createElement`, `cloneElement`); a field inside JSX that a call or a
// variable returns (`{field()}`); what a component inside a GET form renders (the scan reads only the form's own JSX: GET_FORMS
// names what each component sends, nothing checks it); a `formMethod`, `formAction` or `form` carried by a spread; the fields a
// caller passes through ListPage's `search` or the report view's `keep`; a type that is wrong about a value (a cast:
// `"form" as unknown as "div"`; a non-null assertion: `action={maybe!}`; a suppressed type error: `@ts-expect-error` above
// `<F action="/masuk" />`; a type a package declares); a module name that is not a string literal (`import("next/" + "form")`);
// a module loaded through another name (`const r = require; r("next/form")`, `createRequire(…)("next/form")`); what code outside
// src renders or passes to a component in src (it is not read, and a JavaScript file there is not type-checked:
// `createElement(F, { action: "/masuk" })`); what a listed field holds (the list pins its name, not an input's type or what is
// typed in it); and a form package installed after this test.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
// The scan reads every file under src the compiler can read (.ts, .tsx, .mts, .cts and, with allowJs, .js, .jsx, .mjs, .cjs),
// found by walking the directory, with the repository's compiler options: a .ts barrel can re-export a form module, Next builds
// a page of any of these kinds, and the include `src/**/*` would skip a dot-directory (Next still builds app/.well-known/…/page)
// and a .min.js. With noUncheckedIndexedAccess `action={ACTIONS[k]}` can be undefined, which renders a bare form.
const { config } = ts.readConfigFile(join(ROOT, "tsconfig.json"), ts.sys.readFile);
const KINDS = /\.[cm]?[jt]sx?$/;
/** Every file under dir of a kind the compiler reads, following symbolic links (Next's route discovery does), each directory once. */
const walk = (dir: string, seen = new Set<string>()): string[] => {
  const real = realpathSync(dir);
  if (seen.has(real)) return [];
  seen.add(real);
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name);
    const stat = statSync(path, { throwIfNoEntry: false }); // through a link; a dangling link has none
    return stat?.isDirectory() ? walk(path, seen) : stat?.isFile() && KINDS.test(name) ? [path] : [];
  });
};
const repo = (root: string) => ({
  options: ts.parseJsonConfigFileContent({ ...config, include: [], files: [] }, ts.sys, root).options, // the options only: no file list read
  fileNames: walk(join(root, "src")),
});
const REPO = repo(ROOT);
const OVERRIDES: ts.CompilerOptions = { noUncheckedIndexedAccess: true, noEmit: true, incremental: false };

/** The GET forms of src, per file in source order: the names of the fields each one puts in the address. A component tag is
 *  listed as <Tag>: <FormDateRangePicker> sends dari and sampai (src/components/ui/form-date-range.tsx), <HiddenContext> the booking's
 *  layanan, cabang, dokter, mulai, intent and sumber (booking/view.tsx); <FilterFields>, <Button>, <PrimaryAction>, <Link> and <Search> (an icon)
 *  send none. */
const GET_FORMS: Record<string, string[]> = {
  "src/app/(app)/audit/internal/aktivitas/view.tsx": ["<FilterFields> <FormDateRangePicker> cabang jenis tampil"],
  "src/app/(app)/audit/internal/view.tsx": ["<FilterFields> <FormDateRangePicker> cabang"],
  "src/app/(app)/audit/page.tsx": ["<FilterFields> <FormDateRangePicker> aksi id objek sebagai sesi staf"], // row ids; sesi is a vendor support session's id
  "src/app/(app)/jadwal/terdampak/page.tsx": ["<Button> <FormDateRangePicker> <Search> cabang sebab"], // sebab is a staff, room or device row id
  "src/app/(app)/kasir/product-search.tsx": ["<Button> <Search> cabang cari permintaan"], // a product's name or code; the id of the request whose sale is open
  "src/app/(app)/kasir/rekap/page.tsx": ["<Button> cabang hari"], // a branch and a day
  "src/app/(app)/kasir/tutup/page.tsx": ["<FilterFields> cabang kasir status tanggal"], // a branch, a cashier's row id, a state and a day
  "src/app/(app)/keuangan/biaya/@daftar/page.tsx": ["<FilterFields> <FormDateRangePicker> <PeriodNotice> cabang dana kategori"],
  "src/app/(app)/keuangan/buku-besar/mulai/page.tsx": ["<Button> bulan"],
  "src/app/(app)/keuangan/buku-besar/page.tsx": ["<FilterFields> <FormDateRangePicker> <PeriodNotice> bagian cabang jenis"], // jenis=manual: only what a person wrote
  "src/app/(app)/keuangan/buku-besar/akun/[akun]/page.tsx": ["<FilterFields> <FormDateRangePicker> <PeriodNotice> cabang"],
  "src/app/(app)/keuangan/kas-kecil/page.tsx": ["<FilterFields> <FormDateRangePicker> <PeriodNotice> cabang"],
  "src/app/(app)/keuangan/tutup-bulan/page.tsx": ["bulan"],
  "src/app/(app)/keuangan/kewajiban/page.tsx": ["<FilterFields> <FormDateRangePicker> <PeriodNotice> cabang"],
  "src/app/(app)/keuangan/mutasi/view.tsx": ["<FilterFields> <FormDateRangePicker> <PeriodNotice> cabang mesin metode struk"], // a machine's row id, a method and a receipt number; <PeriodNotice> is a sentence and sends nothing
  "src/app/(app)/keuangan/pajak/page.tsx": ["<Button> masa"],
  "src/app/(app)/keuangan/period-bar.tsx": ["<FormDateRangePicker> cabang"], // the branch the page already shows, kept
  "src/app/(app)/keuangan/rekon/bank/page.tsx": ["bulan"],
  "src/app/(app)/laporan/_components/report-filter.tsx": ["<Button> <FormDateRangePicker> cabang {k}"], // every report, Atribusi and Laporan Audit; {k}: a grouping or a view the page already shows, codes
  "src/app/(app)/lead/@daftar/page.tsx": ["<BranchChoice> <FilterFields> lingkup tahap", "<BranchChoice> <FilterFields> <SecondTrack> <SuccessNotice> alasan lingkup segmen tampilan"], // a stage, a view, whose work and a reason, all codes; <BranchChoice> sends cabang
  "src/app/(app)/otomasi/page.tsx": ["<FilterFields> bagian skenario status"], // the page part, a scenario and a state, all codes
  "src/app/(app)/pasien/[id]/hasil/page.tsx": ["<Button> <Field> sebelum sesudah {...}"], // two photo ids
  "src/app/(app)/pasien/[id]/rencana/page.tsx": ["<Button> <Field> <SheetDate> {...}"], // the first day proposed
  "src/app/(app)/pembelian/po/@daftar/page.tsx": ["<FilterFields> cabang cari status"], // the search and the branch the page already shows, and a state
  "src/app/(app)/persetujuan/@daftar/page.tsx": ["<FilterFields> bulan jenis status", "<FilterFields> jenis"], // a month, an approval type and a state
  "src/app/(app)/privasi/permintaan/view.tsx": ["<FilterFields> <StatusBadge> dari hak status"], // from a patient or from a person who is no patient, a right and a state, all codes
  "src/app/(app)/staf/@daftar/page.tsx": ["<FilterFields> segmen status", "<FilterFields> segmen status", "<FilterFields> cabang cari status"], // the page part and a state of an invitation or a credential; the search the page already shows (a colleague's name or role, no patient)
  "src/app/(app)/staf/kehadiran/rekap/page.tsx": ["<Field> <FilterFields> bulan cabang staf {...}"], // PF-1: a month, a branch and a staff member; no patient
  "src/app/(app)/staf/target/page.tsx": ["<FilterFields> cabang periode tampil"], // a branch the page already shows, a month, and everyone or not
  "src/app/(app)/stok/kartu/page.tsx": ["<CardPeriodFields> cabang item"], // the period: <FormDateRangePicker>, dari and sampai
  "src/app/(app)/stok/racik/formula/[id]/buat/page.tsx": ["<Button> <Field> jumlah {...}"], // how much to make
  "src/app/(app)/templat/surat/@daftar/page.tsx": ["<FilterFields> <FormDateRangePicker> pasien"], // the period, and the patient's row id; the name is searched by POST
  "src/app/(dev)/dev/templat/page.tsx": ["<FilterFields> bc"],
  "src/app/(public)/[slug]/booking/view.tsx": [
    "<PrimaryAction> cabang dokter layanan sumber",
    "<FollowChoice> cabang dokter langkah layanan sumber tanggal",
    "<HiddenContext> <PrimaryAction> langkah mulai tanggal",
  ],
  "src/app/vendor/pemulihan/ajukan/page.tsx": ["klinik"],
  "src/app/vendor/tenant/tenant-list.tsx": ["<Search> cari status"], // the vendor's list of clinics: a clinic's name or code, and a state code; no patient
  "src/app/vendor/audit/page.tsx": ["<FilterFields> <FormDateRangePicker> hasil lihat orang peran tenant"],
  "src/components/templates/templates.tsx": ["{k} {p.search.name}"], // ListPage's search
};

type Form = { at: string; how: "post" | "function" | "get" | "unproven"; fields: string };
type Scan = { forms: Form[]; overrides: string[]; foreign: string[]; linked: string[]; javascript: string[] };

// The files of the installed packages that render a <form> whose method this scan cannot see, as the compiler resolves them
// (next/form and the client and app-dir form it maps to; radix-ui/form, @radix-ui/react-form; radix-ui/internal and
// @radix-ui/react-primitive, whose Primitive.form is a form), and by name for a module that does not resolve.
const FORM_FILE = new RegExp([
  String.raw`[/\\]next[/\\](dist[/\\](esm[/\\])?client[/\\](app-dir[/\\])?)?form(\.d)?\.[jt]s$`,
  String.raw`[/\\]radix-ui[/\\]dist[/\\](form|internal)(\.d)?\.[cm]?[jt]s$`,
  String.raw`[/\\]@radix-ui[/\\]react-(form|primitive)[/\\]`,
].join("|"));
const FORM_NAME = /^(next\/(dist\/(esm\/)?client\/(app-dir\/)?)?form|radix-ui\/(form|internal)|@radix-ui\/react-(form|primitive))(\/.*|\.[cm]?js)?$/;
const RADIX_FILE = /[/\\]radix-ui[/\\]dist[/\\]index(\.d)?\.[cm]?[jt]s$/; // radix-ui itself: only some of its names are forms
const CACHES = new WeakMap<ts.Program, ts.ModuleResolutionCache>(); // per program: the temporary repository resolves on its own

/** Every <form> of the file with how it submits before hydration, and every button that overrides that with a method or a URL. */
function scan(program: ts.Program, file: string, label = file): Scan {
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(file);
  if (!sf) throw new Error(`the compiler does not read ${label}`);
  const forms: Form[] = [];
  const overrides: string[] = [];
  const foreign: string[] = [];
  const linked: string[] = [];
  const javascript = /\.[cm]?jsx?$/.test(sf.fileName) ? [label] : []; // the compiler does not type-check JavaScript
  const at = (n: ts.Node) => `${label}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`;
  const attrs = (el: ts.JsxOpeningLikeElement, name: string) =>
    el.attributes.properties.filter((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(sf).toLowerCase() === name.toLowerCase()); // HTML ignores case
  const attr = (el: ts.JsxOpeningLikeElement, name: string) => attrs(el, name)[0];
  // One attribute written twice: React writes some after the others and HTML keeps the first, so the scan cannot tell which counts.
  const twice = (el: ts.JsxOpeningLikeElement, ...names: string[]) => names.some((x) => attrs(el, x).length > 1);
  const literal = (a: ts.JsxAttribute | undefined) => (a?.initializer && ts.isStringLiteral(a.initializer) ? a.initializer.text : undefined);
  const isFunction = (a: ts.JsxAttribute) => {
    if (!a.initializer || !ts.isJsxExpression(a.initializer) || !a.initializer.expression) return false;
    const type = checker.getTypeAtLocation(a.initializer.expression);
    return (type.isUnion() ? type.types : [type]).every((t) => t.getCallSignatures().length > 0);
  };
  const intrinsic = (el: ts.JsxOpeningLikeElement) => /^[a-z][\w-]*$/.test(el.tagName.getText(sf));
  const fieldOf = (el: ts.JsxOpeningLikeElement) => {
    if (twice(el, "name")) return "{name,name}";
    const name = attr(el, "name");
    return name?.initializer ? (literal(name) ?? name.initializer.getText(sf)) : intrinsic(el) ? undefined : `<${el.tagName.getText(sf)}>`;
  };
  const names = (n: ts.Node, out: Set<string>): void => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const field = fieldOf(n);
      if (field) out.add(field);
      if (attr(n, "dangerouslySetInnerHTML")) out.add("{html}"); // raw HTML can hold any field
      if (n.attributes.properties.some(ts.isJsxSpreadAttribute)) out.add("{...}");
    }
    ts.forEachChild(n, (c) => names(c, out)); // returns nothing: forEachChild stops at the first truthy answer
  };
  // <form>, or a tag whose type can be the string "form": const Tag = "form", `as: "form" | "main"`, a string, any, T.f, and
  // a type parameter by its constraint (`as ?? "div"` with T extends ElementType)
  const STRINGS = ts.TypeFlags.Any | ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping;
  const can = (t: ts.Type): boolean => {
    if (t.flags & STRINGS) return true;
    if (t.isStringLiteral()) return t.value.toLowerCase() === "form"; // HTML lowercases a tag name
    if (t.isUnionOrIntersection()) return t.types.some(can);
    if (t.flags & ts.TypeFlags.TypeParameter) {
      const c = checker.getBaseConstraintOfType(t);
      return c !== undefined && c !== t && can(c);
    }
    return false;
  };
  const isForm = (el: ts.JsxOpeningLikeElement) =>
    intrinsic(el) ? el.tagName.getText(sf).toLowerCase() === "form" : can(checker.getTypeAtLocation(el.tagName));
  // The module an import, an export … from, or an import() reads, and the names it takes (undefined: all of it).
  const options = program.getCompilerOptions();
  const cache = CACHES.get(program) ?? ts.createModuleResolutionCache(program.getCurrentDirectory(), (x) => x, options);
  CACHES.set(program, cache);
  const resolve = (spec: string) => ts.resolveModuleName(spec, sf.fileName, options, ts.sys, cache).resolvedModule?.resolvedFileName;
  // How a read was judged a form module: by the file it resolves to, or by its name when it does not resolve.
  const foreignRead = ({ from, names }: { from: string; names?: string[] }) => {
    const file = resolve(from);
    const by = file ? "file" : "name";
    if (file ? FORM_FILE.test(file) : FORM_NAME.test(from)) return by;
    return (file ? RADIX_FILE.test(file) : from === "radix-ui") && (names === undefined || names.some((x) => /Form/.test(x))) ? by : undefined;
  };
  const reads = (n: ts.Node): { from: string; names?: string[] } | undefined => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const clause = n.importClause;
      const b = clause?.namedBindings;
      if (!clause) return { from: n.moduleSpecifier.text, names: [] }; // import "x": side effects only
      if (clause.name || (b && ts.isNamespaceImport(b))) return { from: n.moduleSpecifier.text }; // a default or a namespace
      return { from: n.moduleSpecifier.text, names: b ? b.elements.map((e) => (e.propertyName ?? e.name).text) : [] };
    }
    if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const c = n.exportClause;
      return { from: n.moduleSpecifier.text, names: c && ts.isNamedExports(c) ? c.elements.map((e) => (e.propertyName ?? e.name).text) : undefined };
    }
    const loads = ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require"));
    if (loads && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) return { from: n.arguments[0].text }; // import(), require()
    if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteralLike(n.moduleReference.expression)) {
      return { from: n.moduleReference.expression.text }; // import F = require("…")
    }
    return undefined;
  };
  const visit = (n: ts.Node) => {
    const r = reads(n);
    const by = r && foreignRead(r);
    if (by) foreign.push(`${at(n)} ${by}`);
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      if (attr(n, "form")) linked.push(fieldOf(n) ?? `<${n.tagName.getText(sf)}>`);
      if (isForm(n)) {
        const method = attr(n, "method");
        const action = attr(n, "action");
        const declared = literal(method);
        const how = n.attributes.properties.some(ts.isJsxSpreadAttribute) || twice(n, "method", "action") ? "unproven"
          : method ? (declared === "post" || declared === "get" ? declared : "unproven")
          : action && action.name.getText(sf) === "action" && isFunction(action) ? "function" : "unproven"; // React drops a function under ACTION
        const fields = new Set<string>();
        if (ts.isJsxOpeningElement(n)) n.parent.children.forEach((c) => names(c, fields)); // a self-closing form has none
        forms.push({ at: at(n), how, fields: [...fields].sort().join(" ") });
      }
      const url = attr(n, "formAction");
      if (attr(n, "formMethod") || (url && !isFunction(url)) || twice(n, "formAction")) overrides.push(at(n));
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { forms, overrides, foreign, linked, javascript };
}

/** The scan of every file under root's src that the compiler can read, in one program. */
function scanRepo(root: string, options: ts.CompilerOptions = {}) {
  const parsed = repo(root);
  const program = ts.createProgram(parsed.fileNames, { ...parsed.options, ...OVERRIDES, ...options });
  return parsed.fileNames.map((name) => ({ ...scan(program, name, relative(root, name)), file: relative(root, name) }));
}

/** What the guard holds against a scan: forms that do not show how they submit, buttons that override it, form-module reads,
 *  JavaScript files, and the tags with a form="…" attribute per file. src must have none but the listed tags. */
function judge(found: ReturnType<typeof scanRepo>) {
  const linked: Record<string, string[]> = {};
  for (const x of found) if (x.linked.length > 0) linked[x.file] = x.linked;
  return {
    unproven: found.flatMap((x) => x.forms.filter((f) => f.how === "unproven").map((f) => f.at)),
    overrides: found.flatMap((x) => x.overrides),
    foreign: found.flatMap((x) => x.foreign),
    javascript: found.flatMap((x) => x.javascript),
    linked,
  };
}

/** The GET forms of a scan, per file in source order: their fields. */
function getForms(found: ReturnType<typeof scanRepo>) {
  const gets: Record<string, string[]> = {};
  for (const x of found) for (const f of x.forms) if (f.how === "get") (gets[x.file] ??= []).push(f.fields);
  return gets;
}

/** Every tag of src with a form="…" attribute (it joins a form elsewhere in the page), per file: its field, or <Tag>. */
const LINKED: Record<string, string[]> = {
  // Janji Baru: which free control is used, in a card of its own (the booking form, action={act})
  "src/app/(app)/jadwal/baru/control.tsx": ["control", "control"],
  // Hitung Stok: the rows of the table belong to one form (action={act})
  "src/app/(app)/stok/forms.tsx": ["{`t:${line}`}", "{`w:${line}`}", "{`c:${line}`}", "{`m:${line}`}", "{`n:${line}`}"],
  // Janji Baru: the patient (searched or picked) and the service stand in their own cards; a slot radio there and in Ubah Jadwal (action={act})
  "src/app/(app)/jadwal/bersama/fit-slots.tsx": ["part"], // the hours of several services, posted from onSubmit
  "src/app/(app)/jadwal/bersama/friends.tsx": ["part"], // one hour for all friends, posted from onSubmit
  "src/app/(app)/jadwal/bersama/whole.tsx": ["<FitSlots>"],
  "src/app/(app)/jadwal/rangkaian/form.tsx": ["<CourseRows>"], // a row per session, posted from onSubmit
  "src/app/(app)/jadwal/rangkaian/rows.tsx": ["part", "<CourseRows>"],
  "src/app/(app)/jadwal/janji-forms.tsx": ["start", "patient", "patient", "<ControlChoices>", "version", "services", "<FitSlots>", "<Slots>", "<Slots>"],
  "src/app/(app)/lead/[id]/janji/form.tsx": ["<Slots>"], // the same hour list
  // the version of the text the SOAP form or the letter draft shows, for its sign form (StepUpSign, action={act}); the SOAP form's further submits (action={act})
  "src/app/(app)/pemeriksaan/forms.tsx": ["shown", "<Button>"], // beside the signature
  "src/app/(app)/pemeriksaan/parts.tsx": ["<Button>"], // Simpan of the foot, in view beside every part
  // form="": the PDF of a handed-over copy belongs to no form and is never sent; the browser reads its SHA-256 (pdf-hash.ts)
  "src/app/(app)/privasi/permintaan/forms.tsx": ["<FileInput>"],
};

/** Every `search={…}` a page hands to ListPage, a GET whose text lands in the address, with what that text is (HYG-AUDIT-106). A patient
 *  search is a Server Action form instead: Daftar Pasien, the top search, Paket & Saldo (kasir/paket-saldo/search.tsx). */
const LIST_SEARCHES: Record<string, string> = {
  "src/app/(app)/jadwal/dokter/page.tsx": "a doctor's display name, no patient",
  "src/app/(app)/katalog/promo/page.tsx": "a promo code or a catalog item's name",
  "src/app/(app)/katalog/harga/page.tsx": "a catalog item's name or code",
  "src/app/(app)/katalog/harga-cabang/page.tsx": "a catalog item's name or code",
  "src/app/(app)/katalog/page.tsx": "a catalog item's name or code",
  "src/app/(app)/laporan/kamus-kpi/view.tsx": "a figure's name or a word of its definition (static text)",
  "src/app/(app)/layanan/page.tsx": "a service's name or code",
  "src/app/(app)/pembelian/pemasok/page.tsx": "a supplier company's name or its business contact, no patient",
  "src/app/(app)/pembelian/penerimaan/page.tsx": "a delivery note, a supplier company, a stock item or a batch number, no patient",
  "src/app/(app)/pembelian/po/@daftar/page.tsx": "a PO number, a supplier's name or a stock item",
  "src/app/(app)/pembelian/retur/page.tsx": "a supplier company, a stock item or a batch number, no patient",
  "src/app/(app)/pembelian/utang/@daftar/page.tsx": "an invoice number, a supplier company or a stock item, no patient",
  "src/app/(app)/staf/bayaran/tarif/page.tsx": "a staff member's name, a role or a branch, no patient",
  "src/app/(app)/pembelian/utang/rekening/page.tsx": "a supplier company's name or its bank account number, no patient",
  "src/app/(app)/staf/@daftar/page.tsx": "a staff member's display name or a role, on an owner and manager page; no patient",
  "src/app/(app)/stok/depot/page.tsx": "a stock item's name or a batch number, no patient",
  "src/app/(app)/stok/item/page.tsx": "a stock item's name or code",
  "src/app/(app)/stok/penarikan/page.tsx": "a batch number or a stock item's name, no patient",
  "src/app/(dev)/dev/templat/page.tsx": "the template's sample, synthetic rows",
  "src/app/(dev)/dev/bagian/page.tsx": "the parts gallery, synthetic rows",
};

describe("HYG-AUDIT-105: before hydration a form posts, replays, or is a listed filter", () => {
  let found: ReturnType<typeof scanRepo> = [];

  // One program over src (about 9 s alone): in the hook, whose limit outlasts a busy machine.
  beforeAll(() => {
    found = scanRepo(ROOT);
  });

  it("every <form> in src declares how it submits", () => {
    expect(judge(found)).toEqual({ unproven: [], overrides: [], foreign: [], javascript: [], linked: LINKED });
    // The scan sees the app's forms of each kind, and the .ts files, so the empty lists above are not a pass by accident.
    const forms = found.flatMap((x) => x.forms);
    for (const how of ["post", "function", "get"]) expect(forms.filter((f) => f.how === how).length, how).toBeGreaterThan(5);
    expect(found.filter((x) => x.file.endsWith(".ts")).length).toBeGreaterThan(100);
  });

  it("the GET forms and their fields are the listed filters", () => {
    expect(getForms(found)).toEqual(GET_FORMS);
  });

  it("HYG-AUDIT-106: every ListPage search is decided, and none asks for a patient", () => {
    const calls = REPO.fileNames.map((name) => ({ file: relative(ROOT, name), text: readFileSync(name, "utf8") })).filter((x) => /<ListPage\b/.test(x.text))
      .map((x) => ({ file: x.file, props: [...x.text.matchAll(/\ssearch=\{(.*)/g)].map((m) => m[1]) })).filter((x) => x.props.length > 0);
    expect(calls.map((x) => x.file).sort()).toEqual(Object.keys(LIST_SEARCHES).sort());
    for (const x of calls) for (const p of x.props) expect(p, x.file).not.toMatch(/pasien|no\. ?rm|\bhp\b|telepon|whatsapp/i);
  });

  it("tells planted forms apart", () => {
    const planted = (jsx: string, head = "", ext = "tsx") => {
      const text = `${head} declare const f: (d: unknown) => void; declare const s: string; declare const either: string | ((d: unknown) => void);
        declare const p: object; declare const c: boolean; declare const Tag: "form"; declare const Other: "div"; declare const U: "form" | "main"; declare const W: string;
        declare const T: { f: "form"; g: "div" }; declare const A: any; declare const I: "form" & { k: 1 };
        declare const Picker: (p: object) => null; declare const Button: (p: object) => null; type Lowercase<S extends string> = intrinsic;
        declare const TL: \`f\${string}\`; declare const SM: Lowercase<string>; const x = ${jsx};`;
      const name = join(ROOT, "src", `planted.${ext}`); // in src, so a module resolves from there through the repository's options
      const host: ts.CompilerHost = {
        ...ts.createCompilerHost({}),
        fileExists: (n) => n === name,
        getSourceFile: (n, target) => (n === name ? ts.createSourceFile(n, text, target, true, ext === "ts" ? ts.ScriptKind.TS : ts.ScriptKind.TSX) : undefined),
      };
      // the repository's options (strict: without strictNullChecks `f | undefined` would read as a function), without the libraries;
      // a tag the compiler cannot resolve has the error type, which counts as `any`, so the components are declared
      const found = scan(ts.createProgram([name], { ...REPO.options, ...OVERRIDES, noLib: true, types: [] }, host), name);
      return [...found.forms.map((x) => (x.how === "get" ? `get ${x.fields}` : x.how)), ...found.overrides.map(() => "override"),
        ...found.foreign.map(() => "foreign"), ...found.linked.map((x) => `linked ${x}`)];
    };
    expect(planted(`<form onSubmit={f}><input name="password" /></form>`)).toEqual(["unproven"]);
    expect(planted(`<form className="x" />`)).toEqual(["unproven"]);
    expect(planted(`<div><form onSubmit={f}><form method="post" /></form></div>`)).toEqual(["unproven", "post"]);
    expect(planted(`<form {...p} method="post" />`)).toEqual(["unproven"]);
    expect(planted(`<form action="/masuk" onSubmit={f}><input name="password" /></form>`)).toEqual(["unproven"]);
    expect(planted(`<form action={s} />`)).toEqual(["unproven"]);
    expect(planted(`<form action={either}><input name="nik" /></form>`)).toEqual(["unproven"]);
    expect(planted(`<form method={s} action={f} />`)).toEqual(["unproven"]);
    expect(planted(`<form method="" />`)).toEqual(["unproven"]);
    expect(planted(`<form method="post" onSubmit={f}><input name="password" /></form>`)).toEqual(["post"]);
    expect(planted(`<form action={f}><input name="code" /></form>`)).toEqual(["function"]);
    expect(planted(`<form action={(d) => f(d)} />`)).toEqual(["function"]);
    expect(planted(`<form method="get"><input name="q" /><div><select name="cabang" /><input name={s} /></div></form>`)).toEqual(["get cabang q {s}"]);
    expect(planted(`<form method="post"><button formMethod="get" /><button formAction="/x" /><button formAction={s} /></form>`)).toEqual(["post", "override", "override", "override"]);
    expect(planted(`<form action={f}><button formAction={f} /></form>`)).toEqual(["function"]);
    expect(planted(`<div><Form onSubmit={f} /><formx /></div>`, `declare const Form: (p: object) => null;`)).toEqual([]); // a component, not a form
    expect(planted(`<form action={c ? f : undefined}><input name="nik" /></form>`)).toEqual(["unproven"]); // React renders a bare form
    expect(planted(`<form method="get"><select name="cabang" /><Picker /></form>`)).toEqual(["get <Picker> cabang"]);
    expect(planted(`<form method="get"><select name="cabang" /><input {...p} /></form>`)).toEqual(["get cabang {...}"]);
    expect(planted(`<form method="get"><Picker name="hp" {...p} /></form>`)).toEqual(["get hp {...}"]);
    expect(planted(`<div><Tag onSubmit={f}><input name="password" /></Tag><Other /></div>`)).toEqual(["unproven"]);
    expect(planted(`<Tag method="get"><input name="q" /></Tag>`)).toEqual(["get q"]);
    expect(planted(`<div />`, `import Form from "next/form";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `import { Root } from "@radix-ui/react-form";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `import { Form as F } from "radix-ui";`)).toEqual(["foreign"]); // radix-ui 1.8 exports Form
    expect(planted(`<div />`, `import * as R from "radix-ui";`)).toEqual(["foreign"]); // <R.Form.Root>
    expect(planted(`<div />`, `import R from "radix-ui";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `export { default as Form } from "next/form";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `export * from "@radix-ui/react-form";`)).toEqual(["foreign"]);
    expect(planted(`import("next/form")`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `import "radix-ui";`)).toEqual([]);
    expect(planted(`<div><U><input name="email" /></U><W /><T.f /><T.g /></div>`)).toEqual(["unproven", "unproven", "unproven"]);
    expect(planted(`<div><input form="x" /></div>`)).toEqual(["linked <input>"]);
    expect(planted(`<div />`, `import { Slot } from "radix-ui";`)).toEqual([]);
    expect(planted(`<div><input name="hp" form="cari" /><Button form="cari" /></div>`)).toEqual(["linked hp", "linked <Button>"]);
    // by the file a module resolves to, not its name (review r4)
    expect(planted(`<div />`, `import * as RForm from "radix-ui/form";`)).toEqual(["foreign"]); // <RForm.Root>
    expect(planted(`<div />`, `import Form from "next/dist/client/form";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `import Form from "next/form.js";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `export * from "radix-ui";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `export { Slot, Label as L } from "radix-ui";`)).toEqual([]);
    expect(planted(`<div />`, `export { Form as F } from "radix-ui";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `import { Button } from "@/components/ui/button";`)).toEqual([]);
    expect(planted("import(`next/form`)")).toEqual(["foreign"]);
    expect(planted(`require("next/form")`)).toEqual(["foreign"]);
    expect(planted(`0`, `import F = require("radix-ui/form");`)).toEqual(["foreign"]);
    expect(planted(`0`, `export { default as Form } from "next/form";`, "ts")).toEqual(["foreign"]); // a .ts barrel
    // a type parameter by its constraint, any, an intersection
    expect(planted(`0`, `function Box<T extends "div" | "form">(as: T) { const C = as ?? "div"; return <C><input name="password" /></C>; }`)).toEqual(["unproven"]);
    expect(planted(`0`, `function Box<T extends "div" | "main">(as: T) { const C = as; return <C />; }`)).toEqual([]);
    expect(planted(`<div><A><input name="password" /></A><I /></div>`)).toEqual(["unproven", "unproven"]);
    // review r5: the app-dir form next/form maps to, radix-ui's Primitive, a path only resolution names, every string type
    expect(planted(`<div />`, `import Form from "next/dist/client/app-dir/form";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `import { Primitive } from "radix-ui/internal";`)).toEqual(["foreign"]); // <Primitive.form>
    expect(planted(`<div />`, `import Form from "../node_modules/next/form";`)).toEqual(["foreign"]);
    expect(planted(`<div><TL /><SM /></div>`)).toEqual(["unproven", "unproven"]); // `f${string}`, Lowercase<string>
    // review r6: the esm build of the app-dir form by its file and by its name, @radix-ui/react-primitive, an index lookup
    expect(planted(`<div />`, `import Form from "next/dist/esm/client/app-dir/form";`)).toEqual(["foreign"]);
    expect(planted(`<div />`, `import Form from "next/dist/esm/client/app-dir/form.mjs";`)).toEqual(["foreign"]); // does not resolve
    expect(planted(`<div />`, `import { Primitive } from "@radix-ui/react-primitive";`)).toEqual(["foreign"]); // <Primitive.form>
    expect(planted(`<form action={ACTIONS[s]} />`, `declare const ACTIONS: { [k: string]: (d: unknown) => void };`)).toEqual(["unproven"]);
    // review r7: an attribute in another case (HTML ignores case; a .jsx file is not type-checked)
    expect(planted(`<form method="post"><button formmethod="get" /><button FormAction="/x" /></form>`)).toEqual(["post", "override", "override"]);
    // review r8: an attribute the scan reads, written twice (React writes method, action and name after the rest; HTML keeps the first)
    expect(planted(`<form method="post" METHOD="get"><input name="password" /></form>`)).toEqual(["unproven"]);
    expect(planted(`<form method="post" method="get" />`)).toEqual(["unproven"]);
    expect(planted(`<form action={f} ACTION="/masuk"><input name="password" /></form>`)).toEqual(["unproven"]);
    expect(planted(`<form method="get"><input name="q" NAME="password" /></form>`)).toEqual(["get {name,name}"]);
    expect(planted(`<form method="post"><button formAction={f} FORMACTION="/x" /></form>`)).toEqual(["post", "override"]);
    // a file the compiler does not read fails the scan instead of passing with nothing found
    // review r9: React runs a function only under the exact name `action`; a tag name in any case; raw HTML in a form
    expect(planted(`<A ACTION={f}><input name="password" /></A>`)).toEqual(["unproven"]);
    expect(planted(`<form Action={f}><input name="password" /></form>`)).toEqual(["unproven"]);
    expect(planted(`<fOrm><input name="password" /></fOrm>`)).toEqual(["unproven"]);
    expect(planted(`<UP><input name="password" /></UP>`, `declare const UP: "FORM";`)).toEqual(["unproven"]);
    expect(planted(`<form method="get"><input name="q" /><div dangerouslySetInnerHTML={{ __html: "" }} /></form>`)).toEqual(["get q {html}"]);
    // review r10: a method in upper case is another value; formMethod and formAction on a component; a lower-case member tag
    expect(planted(`<form method="GET"><input name="password" /></form>`)).toEqual(["unproven"]);
    expect(planted(`<form method="post"><Button formMethod="get" /><Button formAction="/x" /></form>`)).toEqual(["post", "override", "override"]);
    expect(planted(`<t.f><input name="password" /></t.f>`, `declare const t: { f: "form" };`)).toEqual(["unproven"]);
    // review r11: a button's override on an opening tag and from an expression; fields in an attribute's JSX and among a
    // component's children; raw HTML on a component; and per rule the tag shape and kind no control had (a spread, a function
    // action and a pair on a component form; a spread on an opening tag; a pair of formAction or of name on an opening component
    // tag; fields in a fragment and behind a condition; a form="…" from an expression on an opening component tag; a form or a
    // button behind a condition, in an attribute's JSX and in a fragment)
    expect(planted(`<form method="post"><button formMethod={s}>Cari</button><Button formAction="/x">Kirim</Button></form>`)).toEqual(["post", "override", "override"]);
    expect(planted(`<form method="get"><Picker label={<input name="a" />}><input name="b" /></Picker></form>`)).toEqual(["get <Picker> a b"]);
    expect(planted(`<form method="get"><Picker dangerouslySetInnerHTML={{ __html: "" }}></Picker></form>`)).toEqual(["get <Picker> {html}"]);
    expect(planted(`<Tag {...p} method="post"><input name="password" /></Tag>`)).toEqual(["unproven"]);
    expect(planted(`<Tag action={f}><input name="code" /></Tag>`)).toEqual(["function"]);
    expect(planted(`<Tag method="post" METHOD="get" />`)).toEqual(["unproven"]);
    expect(planted(`<form method="get"><div {...p}><input name="q" /><>{c && <input name="a" />}</></div></form>`)).toEqual(["get a q {...}"]);
    expect(planted(`<form method="post"><Button formAction={f} FORMACTION="/x">Kirim</Button></form>`)).toEqual(["post", "override"]);
    expect(planted(`<form method="get"><Picker name="a" NAME="b"></Picker></form>`)).toEqual(["get {name,name}"]);
    expect(planted(`<div><Button form={s}>Cari</Button></div>`)).toEqual(["linked <Button>"]);
    expect(planted(`<div>{c && <form><input name="password" /></form>}<Picker label={<form />} /><>{<button formMethod="get" />}</></div>`)).toEqual(["unproven", "unproven", "override"]);
    const none = ts.createProgram([], { ...REPO.options, ...OVERRIDES, noLib: true, types: [] });
    expect(() => scan(none, join(ROOT, "src", "absent.tsx"))).toThrow(/does not read/);
  });

  it("reads every file under src: each kind, a dot-directory, a .min.js, a linked file or directory; JavaScript fails; modules by their own resolution; the guard holds it as src (reviews r6-r11)", () => {
    const root = mkdtempSync(join(tmpdir(), "form-method-"));
    try {
      const put = (path: string, text: string) => {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), text);
      };
      const bare = `export default function X() { return <form><input name="password" /></form>; }\n`;
      put("src/app/a/page.jsx", bare); // pages Next builds, imported by nothing
      put("src/app/b/page.js", bare);
      put("src/app/d/page.js", `import { createElement } from "react";\nexport default function D() { return createElement("main"); }\n`);
      put("src/app/k/page.tsx", `export default function K() {\n  return <main><form method="get"><input name="q" /></form><form method="post"><button formMethod="get" /></form>` +
        `<input name="cabang" form="cari" /></main>;\n}\n`); // a GET form, an override and a linked field
      put("src/app/c/page.tsx", `import "./.old/form"; import "../lib/legacy.min.js";\nexport default function C() { return null; }\n`);
      put("src/app/c/.old/form.tsx", bare); // a dot-directory
      put("src/app/lib/legacy.min.js", bare); // a .min.js
      put("src/lib/a.mjs", `export { default } from "next/form";\n`); // modules of the other kinds
      put("src/lib/b.cjs", `module.exports = require("next/form");\n`);
      put("src/lib/c.mts", `export * from "next/form";\n`);
      put("src/lib/d.cts", `import F = require("next/form");\nexport = F;\n`);
      put("src/app/.well-known/change-password/page.tsx", bare); // a page in a dot-directory, imported by nothing
      // nothing resolves here but two packages: the name rules, radix-ui by its names, and the radix files by the file
      put("src/lib/e.ts", `export * from "radix-ui/form";\n`);
      put("src/lib/f.ts", `export * from "radix-ui/internal/x";\n`);
      put("src/lib/g.ts", `export { Form } from "radix-ui";\n`);
      put("src/lib/h.ts", `export { Slot } from "radix-ui";\n`);
      put("src/lib/j.ts", `export * from "next/form.js";\nexport * from "radix-ui/internal.cjs";\n`); // a name with its file's extension
      put("src/lib/i.ts", `export * from "@radix-ui/react-primitive";\nexport * from "@radix-ui/react-form";\n`);
      put("legacy/page.tsx", bare); // outside src, linked in: a file, a directory, a dangling link, a loop
      put("legacy/dir/page.tsx", bare);
      mkdirSync(join(root, "src/app/masuk-lama"), { recursive: true });
      symlinkSync(join(root, "legacy/page.tsx"), join(root, "src/app/masuk-lama/page.tsx"));
      symlinkSync(join(root, "legacy/dir"), join(root, "src/app/lama"));
      symlinkSync(join(root, "legacy/none.tsx"), join(root, "src/app/hilang.tsx"));
      symlinkSync(join(root, "src/app"), join(root, "src/app/putar"));
      for (const pkg of ["react-primitive", "react-form"]) {
        put(`node_modules/@radix-ui/${pkg}/package.json`, JSON.stringify({ name: `@radix-ui/${pkg}`, types: "index.d.ts" }));
        put(`node_modules/@radix-ui/${pkg}/index.d.ts`, "export declare const Root: unknown;\n");
      }
      const scanned = scanRepo(root, { noLib: true, types: [] });
      const found = scanned.map((x) => [x.file, [...x.forms.map((f) => f.how), ...x.foreign.map((f) => `foreign ${f.split(" ").pop()}`),
          ...x.javascript.map(() => "javascript")].join(" ")]);
      expect(Object.fromEntries(found)).toEqual({
        "src/app/a/page.jsx": "unproven javascript",
        "src/app/b/page.js": "unproven javascript",
        "src/app/d/page.js": "javascript", // neither JSX nor a form module
        "src/app/k/page.tsx": "get post",
        "src/app/c/.old/form.tsx": "unproven",
        "src/app/c/page.tsx": "",
        "src/app/lib/legacy.min.js": "unproven javascript",
        "src/lib/a.mjs": "foreign name javascript",
        "src/lib/b.cjs": "foreign name javascript",
        "src/lib/c.mts": "foreign name",
        "src/lib/d.cts": "foreign name",
        "src/app/.well-known/change-password/page.tsx": "unproven",
        "src/lib/e.ts": "foreign name",
        "src/lib/f.ts": "foreign name",
        "src/lib/g.ts": "foreign name",
        "src/lib/h.ts": "",
        "src/lib/i.ts": "foreign file foreign file",
        "src/lib/j.ts": "foreign name foreign name",
        "src/app/masuk-lama/page.tsx": "unproven",
        "src/app/lama/page.tsx": "unproven",
      });
      // the guard holds the same against it as against src
      expect(judge(scanned)).toEqual({
        unproven: [".well-known/change-password/page.tsx", "a/page.jsx", "b/page.js", "c/.old/form.tsx", "lama/page.tsx", "lib/legacy.min.js",
          "masuk-lama/page.tsx"].map((f) => `src/app/${f}:1`),
        overrides: ["src/app/k/page.tsx:2"],
        foreign: ["a.mjs:1 name", "b.cjs:1 name", "c.mts:1 name", "d.cts:1 name", "e.ts:1 name", "f.ts:1 name", "g.ts:1 name", "i.ts:1 file",
          "i.ts:2 file", "j.ts:1 name", "j.ts:2 name"].map((f) => `src/lib/${f}`),
        javascript: ["src/app/a/page.jsx", "src/app/b/page.js", "src/app/d/page.js", "src/app/lib/legacy.min.js", "src/lib/a.mjs", "src/lib/b.cjs"],
        linked: { "src/app/k/page.tsx": ["cabang"] },
      });
      expect(getForms(scanned)).toEqual({ "src/app/k/page.tsx": ["q"] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
