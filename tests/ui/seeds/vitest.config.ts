// HYG-AUDIT-61: the browser-spec seeds run only through scripts/ui-run.sh, never in `pnpm test`.
// A seed creates a throwaway database and leaves it for the browser run (the runner drops it), so the
// files are named *.seed.ts, outside Vitest's default *.test/*.spec include; tsc still typechecks them.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: fileURLToPath(new URL("../../..", import.meta.url)),
    include: ["tests/ui/seeds/*.seed.ts"],
    setupFiles: ["tests/ui/seeds/_hold-handshake.ts"],
    hookTimeout: 300_000,
    testTimeout: 300_000,
  },
});
