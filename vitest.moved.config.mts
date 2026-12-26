// The suite at another moment, for what breaks on the first days of a month or year. Not part of `pnpm test`:
//   TEST_CLOCK=2027-01-01T00:30:00+07:00 pnpm vitest run --config vitest.moved.config.mts [paths]
// The clock starts at that moment and runs on (tests/rls/moved-clock.ts says what is not moved). The first run builds its own migrated template.
import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.mts";

const at = Date.parse(process.env.TEST_CLOCK ?? "");
if (Number.isNaN(at)) throw new Error("TEST_CLOCK must be a moment, for example 2027-01-01T00:30:00+07:00");
process.env.TEST_CLOCK_OFFSET ??= String(at - Date.now());

export default mergeConfig(base, defineConfig({ test: { setupFiles: ["./tests/rls/moved-clock.setup.ts"], env: { TEST_CLOCK_OFFSET: process.env.TEST_CLOCK_OFFSET } } }));
