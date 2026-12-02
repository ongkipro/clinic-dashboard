#!/usr/bin/env node
// Repository documentation & contract gate (`pnpm docs:check`).
// 1. Always verifies the public repo's docs pointer hub and extracted machine-readable test contracts.
// 2. When the private companion docs repo (../clinic-dashboard-docs or DOCS_REPO_DIR) is present locally,
//    also runs full spec <-> TASKS traceability, M9 evidence validation, and contract drift detection.
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const REQUIRED = [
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

const docsDir = resolve(process.env.DOCS_REPO_DIR ?? join(ROOT, "..", "clinic-dashboard-docs"));
const specDir = join(docsDir, "spec");
const docsTasks = join(docsDir, "TASKS.md");

if (existsSync(specDir) && existsSync(docsTasks)) {
  execFileSync("python3", [join(ROOT, "scripts/check-traceability.py"), specDir, "--tasks", docsTasks], {
    stdio: "inherit",
  });
  execFileSync(process.execPath, [join(ROOT, "scripts/sync-contracts.mjs"), "--check"], {
    stdio: "inherit",
  });
  const m9Check = join(docsDir, "scripts/check-m9-evidence.mjs");
  if (existsSync(m9Check)) {
    execFileSync(process.execPath, [m9Check], { stdio: "inherit" });
  }
} else {
  console.log("PASS docs:check (standalone contracts + docs/README.md verified; full spec traceability runs locally when ../clinic-dashboard-docs is checked out)");
}
