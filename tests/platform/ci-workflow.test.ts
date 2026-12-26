// The CI workflows are split into parallel jobs. Two mistakes would lose checks while the run stays green: a job that the final
// `verify` job does not wait for, and a shard missing from a matrix. No YAML parser is installed, so this reads the text.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (name: string) => {
  const text = readFileSync(`.github/workflows/${name}`, "utf8");
  const jobs = text.slice(text.indexOf("\njobs:\n")).split(/\n(?= {2}[a-z][\w-]*:\n)/).slice(1);
  return new Map(jobs.map((j) => [j.trim().split(":")[0], j]));
};
const needs = (job = "") => (job.match(/^ {4}needs: \[(.*)\]$/m)?.[1] ?? "").split(", ").sort();

describe.each([["ci.yml", "test", 8], ["ui-nightly.yml", "browser", 4]] as const)("%s", (file, sharded, shards) => {
  const jobs = read(file);

  it("verify waits for every other job and fails unless each one succeeded", () => {
    const verify = jobs.get("verify");
    expect(needs(verify)).toEqual([...jobs.keys()].filter((j) => j !== "verify").sort());
    expect(verify).toContain("if: ${{ always() }}");
    expect(verify).toContain("RESULTS: ${{ join(needs.*.result, ' ') }}");
    expect(verify).toContain('[ "$r" = success ] || exit 1');
  });

  it("runs every shard, and no job may fail quietly", () => {
    const job = jobs.get(sharded);
    expect(job).toContain(`shard: [${Array.from({ length: shards }, (_, i) => i + 1).join(", ")}]`);
    expect(job).toContain(`(\${{ matrix.shard }}/${shards})`);
    expect(job).toContain("${{ strategy.job-total }}");
    expect([...jobs.values()].join("\n")).not.toContain("continue-on-error");
  });
});

describe("ci.yml", () => {
  it("keeps every check", () => {
    const all = [...read("ci.yml").values()].join("\n");
    for (const run of ["pnpm typecheck", "pnpm lint", "pnpm db:migrate", "pnpm test ", "pnpm build", "pnpm audit --prod", "pnpm docs:check", "pnpm docs:promotion", "docker build ", "tests/platform/image-migrate.sh", "node scripts/record-digest.mjs"])
      expect(all, run).toContain(`run: ${run}`);
    expect(all.match(/RUN_BACKUP_DRILL: "1"/g)).toHaveLength(1);
  });
});
