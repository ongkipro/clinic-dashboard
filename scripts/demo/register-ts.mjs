// `pnpm demo:seed` entry hook (HYG-DEMO-1, audit H-17). guard.ts and reset.ts run under plain Node type
// stripping, but seed.ts drives about seventy application modules under src/ that are written for the bundler
// (extensionless relative imports, TypeScript parameter properties, a JSON import without an import attribute),
// which strip-only Node rejects. This hook resolves those imports and transpiles repository TypeScript with the
// already-installed `typescript` compiler; it changes nothing else.
// lazy: delete this file and run `node scripts/demo/seed.ts` once src/** is plain-Node compatible.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const RELATIVE = /^\.{1,2}\//;
const HAS_EXTENSION = /\.(?:[cm]?[jt]sx?|json)$/;
const TYPESCRIPT = /\.tsx?$/;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (RELATIVE.test(specifier) && !HAS_EXTENSION.test(specifier) && TYPESCRIPT.test(context.parentURL ?? "")) {
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        try {
          return nextResolve(specifier + suffix, context);
        } catch {
          // not this candidate; the plain resolution below reports the original error
        }
      }
    }
    const resolved = nextResolve(specifier, context);
    // src/modules/org/access/access.ts imports its generated JSON without `with { type: "json" }`.
    return resolved.url.endsWith(".json") ? { ...resolved, importAttributes: { type: "json" } } : resolved;
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || !TYPESCRIPT.test(url) || url.includes("/node_modules/")) return nextLoad(url, context);
    const fileName = fileURLToPath(url);
    const { outputText } = ts.transpileModule(readFileSync(fileName, "utf8"), {
      fileName,
      // Class-field semantics as tsconfig.json (target ES2017) gives Next.js and Vitest: assignment, not define.
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2023,
        useDefineForClassFields: false,
        jsx: ts.JsxEmit.ReactJSX,
      },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});
