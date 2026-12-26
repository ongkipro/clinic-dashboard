#!/usr/bin/env node
// Repository documentation & contract gate (`pnpm docs:check`).
// 1. Always verifies the public repo's docs pointer hub, CODEMAP.md and extracted machine-readable test contracts
//    (`codemap --check` too where codemap is installed).
// 2. When the private companion docs repo (../clinic-dashboard-docs or DOCS_REPO_DIR) is present locally,
//    also runs full spec <-> TASKS traceability, M9 evidence validation, contract drift detection, and `codemap --check` on
//    its own CODEMAP.md when it has one.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const REQUIRED = [
  "CODEMAP.md",
  "docs/README.md",
  "tests/contracts/README.md",
  "tests/contracts/02-prd-contracts.md",
  "tests/contracts/07-role-matrix.md",
  "tests/contracts/19-navigation-catalogue.md",
];

for (const rel of REQUIRED) {
  const full = join(ROOT, rel);
  if (!existsSync(full) || statSync(full).size === 0) {
    console.error(`FAIL docs:check — missing or empty: ${rel}`);
    process.exit(1);
  }
}

// A repository's CODEMAP.md is complete and current (every member of its coverage block linked, no broken link, every entry with
// a note). `codemap` ships with the owner's dotfiles, not with this repository, so a machine without it (CI) skips the step.
function checkCodemap(root) {
  try {
    execFileSync("codemap", ["--root", root, "--check"], { stdio: "inherit" });
  } catch (error) {
    if (error.code !== "ENOENT") process.exit(1);
    console.log(`SKIP codemap --check ${root} (codemap is not installed)`);
  }
}
checkCodemap(ROOT);

const docsDir = resolve(process.env.DOCS_REPO_DIR ?? join(ROOT, "..", "clinic-dashboard-docs"));
const specDir = join(docsDir, "spec");
const docsTasks = join(docsDir, "TASKS.md");

if (existsSync(join(docsDir, "CODEMAP.md"))) checkCodemap(docsDir);
if (existsSync(specDir) && existsSync(docsTasks)) {
  execFileSync("python3", [join(ROOT, "scripts/check-traceability.py"), specDir, "--tasks", docsTasks], {
    stdio: "inherit",
  });
  execFileSync(process.execPath, [join(ROOT, "scripts/sync-contracts.mjs"), "--check"], {
    stdio: "inherit",
  });
  // The posting matrix of spec 11 names exactly the events the newest ledger_post_event answers (MW-7).
  const bodies = readdirSync(join(ROOT, "drizzle")).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(join(ROOT, "drizzle", f), "utf8")).filter((t) => t.includes("FUNCTION public.ledger_post_event("));
  const body = bodies.at(-1).split("FUNCTION public.ledger_post_event(").at(-1).split("--> statement-breakpoint")[0];
  const posts = new Set([...body.matchAll(/^ *WHEN '([A-Z]\w+)' THEN/gm)].map((m) => m[1]));
  const matrix = readFileSync(join(specDir, "11-BILLING-PAYMENTS.md"), "utf8").split("### Canonical posting-trigger matrix")[1].split("All original journals")[0];
  const named = new Set(matrix.split("\n").filter((l) => l.startsWith("| `")).flatMap((l) => [...l.split("|")[1].matchAll(/`(\w+)`/g)].map((m) => m[1])));
  const differ = [...[...posts].filter((e) => !named.has(e)).map((e) => `${e} posts, spec 11 does not name it`), ...[...named].filter((e) => !posts.has(e)).map((e) => `${e} is in spec 11, ledger_post_event does not answer it`)];
  if (differ.length) { console.error(`FAIL docs:check, posting matrix:\n${differ.join("\n")}`); process.exit(1); }
  console.log(`PASS posting matrix (${posts.size} events)`);
  const m9Check = join(docsDir, "scripts/check-m9-evidence.mjs");
  if (existsSync(m9Check)) {
    execFileSync(process.execPath, [m9Check], { stdio: "inherit" });
  }
} else {
  console.log("PASS docs:check (standalone contracts + docs/README.md verified; full spec traceability runs locally when ../clinic-dashboard-docs is checked out)");
}
