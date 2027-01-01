// T-005 restore drill (DR-1): runs ops/pgbackrest/restore-drill.sh, which needs Docker.
// Opt-in with RUN_BACKUP_DRILL=1 because it takes about 90 s; CI sets it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TARGETS } from "../milestones/m9/nfr-probes.mjs";

const drill = join(import.meta.dirname, "../../ops/pgbackrest/restore-drill.sh");
const read = (p: string) => readFileSync(join(import.meta.dirname, "../..", p), "utf8");

// HYG-AUDIT-119: the runbook's last-resort commands. Without a target action PostgreSQL pauses read-only at the target, and a target
// without a UTC offset is read in the server's zone (UTC): 7 hours late. restore-drill.sh runs both commands with these options.
describe("RELEASE.md last-resort restore commands", () => {
  const commands = [...read("RELEASE.md").matchAll(/`(pgbackrest [^`]*\brestore)`/g)].map((m) => m[1]);
  it("promote at the target, and give the time with an explicit offset", () => {
    expect(commands).toHaveLength(2);
    for (const c of commands) expect(c).toContain(" --target-action=promote ");
    expect(commands.find((c) => c.includes("--type=immediate"))).toContain("--set=<");
    expect(commands.find((c) => c.includes("--type=time"))).toMatch(/--target="YYYY-MM-DD HH:MM:SS\+07"/);
    expect(read("RELEASE.md")).toContain("select pg_is_in_recovery()");
  });
  it("are the ones the drill exercises", () => {
    const script = read("ops/pgbackrest/restore-drill.sh");
    expect(script).toMatch(/--type=immediate --target-action=promote/);
    expect(script).toMatch(/--type=time --target-action=promote/);
  });
});

// NFR-3 and DR-1 promise a recovery within 2 hours; the drill once allowed 4.
it("the restore drill fails above the recovery time NFR-3 allows", () => {
  const limits = [...read("ops/pgbackrest/restore-drill.sh").matchAll(/rto_elapsed" -gt (\d+)/g)].map((m) => Number(m[1]));
  expect(limits).toEqual([TARGETS["NFR-3"].rto_seconds]);
});

// HYG-AUDIT-119: crash recovery empties pg_stat_archiver, so an earlier WAL gap can no longer be told apart; the probe asks for a backup
// (tests/observability/ops.test.ts) and the runbook says so.
describe("an unclean database restart", () => {
  it("is followed by a new off-server backup in the db-down runbook and the object storage guide", () => {
    const dbDown = read("OBSERVABILITY.md").split("### db-down")[1].split("\n### ")[0];
    expect(dbDown).toMatch(/was not properly shut down[^;]*`docker exec <database container> backup\.sh diff`/);
    expect(read("deploy/object-storage.md").replace(/\s+/g, " ")).toContain("run `backup.sh diff` after every unclean database restart");
  });
});

// The probe trusts a recorded backup to close a gap that opened before it finished (ops.ts evaluateBackup). That holds because pgBackRest
// fails a backup when a WAL segment between its start and stop is missing from the repository (archive-check, on by default).
describe("a backup that lost one of its own WAL segments", () => {
  it("fails and is not recorded: nothing turns pgBackRest's archive-check off", () => {
    for (const p of ["ops/pgbackrest/backup.sh", "ops/pgbackrest/entrypoint-pgbackrest.sh", "ops/pgbackrest/Dockerfile", "deploy/production/database.compose.yaml",
      "deploy/production/README.md", "deploy/object-storage.md"]) expect(read(p), p).not.toMatch(/archive[-_]check|--no-online/i);
  });
});

// INTEGRATION-OPEN, WAL: pgBackRest answers success for WAL it dropped, so the probe saw nothing. The archive command now fails once for each
// dropped file; that failure is what evaluateBackup turns into wal_gap_possible (tests/observability/ops.test.ts). pgBackRest is a stub here,
// with the lines it prints; restore-drill.sh runs the real one.
describe("the archive command and a dropped WAL file", () => {
  const script = join(import.meta.dirname, "../../ops/pgbackrest/pgbackrest-archive-push.sh");
  const DROP = (f: string) => `P00   WARN: dropped WAL file '${f}' because archive queue exceeded 8GB`;
  function archiver(o: { spool?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "archive-push-"));
    writeFileSync(join(dir, "pgbackrest"), `#!/bin/sh\necho "$@" >> "${dir}/calls"\ncat "${dir}/says"\nexit "$(cat "${dir}/rc")"\n`, { mode: 0o755 });
    const push = (file: string, says: string, rc = 0) => {
      writeFileSync(join(dir, "says"), `${says}\n`);
      writeFileSync(join(dir, "rc"), String(rc));
      const r = spawnSync("bash", [script, "klinikmu", `pg_wal/${file}`], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PGBACKREST_SPOOL_PATH: o.spool ?? dir } });
      return { rc: r.status, log: r.stderr };
    };
    return { dir, push, calls: () => readFileSync(join(dir, "calls"), "utf8").trim().split("\n") };
  }
  const [W1, W2] = ["000000010000000000000001", "000000010000000000000002"];

  it("fails once for each dropped file, then lets PostgreSQL go on; pgBackRest's line stays in the log", () => {
    const a = archiver();
    try {
      const first = a.push(W1, DROP(W1));
      expect(first.rc).toBe(1);
      expect(first.log).toContain(DROP(W1));
      expect(first.log).toContain("run backup.sh diff");
      expect(a.push(W1, DROP(W1)).rc).toBe(0); // PostgreSQL's retry a second later
      expect([a.push(W2, DROP(W2)).rc, a.push(W2, DROP(W2)).rc]).toEqual([1, 0]); // a drop after a backup must be seen too
      expect(a.calls()[0]).toBe(`--stanza=klinikmu --log-level-console=info archive-push pg_wal/${W1}`); // the drop is a WARN line: no quieter setting may hide it
    } finally {
      rmSync(a.dir, { recursive: true, force: true });
    }
  });
  it("passes an ordinary answer through, and never holds WAL back when it cannot note the drop", () => {
    const a = archiver();
    const b = archiver({ spool: "/nonexistent" });
    try {
      expect(a.push(W1, `P00   INFO: pushed WAL file '${W1}' to the archive asynchronously`).rc).toBe(0);
      expect(a.push(W1, "P00  ERROR: [082]: unable to push WAL file", 82).rc).toBe(82);
      expect(existsSync(join(a.dir, "dropped-wal-reported"))).toBe(false);
      const r = b.push(W1, DROP(W1));
      expect(r.rc).toBe(0);
      expect(r.log).toContain("the backup probe does not see this gap");
    } finally {
      for (const x of [a, b]) rmSync(x.dir, { recursive: true, force: true });
    }
  });
  it("is what the database image archives with, under a name pgBackRest's own check accepts", () => {
    expect(read("ops/pgbackrest/entrypoint-pgbackrest.sh")).toContain('-c "archive_command=pgbackrest-archive-push.sh ${PGBACKREST_STANZA} %p"');
    expect(read("ops/pgbackrest/Dockerfile")).toContain("COPY --chmod=0755 pgbackrest-archive-push.sh /usr/local/bin/");
  });
});

describe.skipIf(process.getuid?.() === 0)("backup.sh archive timeout", () => {
  const script = join(import.meta.dirname, "../../ops/pgbackrest/backup.sh");
  /** `stanza`: the exit codes that stanza-create gives in turn; the last one stays. */
  function runBackup(infoCode: number, stanza: number[] = [0]) {
    const dir = mkdtempSync(join(tmpdir(), "backup-sh-"));
    writeFileSync(join(dir, "info-code"), String(infoCode));
    writeFileSync(
      join(dir, "pgbackrest"),
      `#!/bin/sh\necho "$@" >> "${dir}/calls"\nlast=""\nfor a in "$@"; do last="$a"; done\nif [ "$last" = "info" ]; then\n  printf '[{"status":{"code":%s}}]\\n' "$(cat "${dir}/info-code")"\nfi\nif [ "$last" = "stanza-create" ]; then\n  n=$(grep -c " stanza-create$" "${dir}/calls")\n  set -- ${stanza.join(" ")}\n  [ "$n" -gt $# ] && n=$#\n  shift $((n - 1))\n  exit "$1"\nfi\n`,
      { mode: 0o755 },
    );
    writeFileSync(join(dir, "sleep"), "#!/bin/sh\n", { mode: 0o755 });
    try {
      const r = spawnSync("bash", [script, "full", "1"], {
        encoding: "utf8",
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PGBACKREST_STANZA: "klinikmu" },
      });
      const calls = existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8").trim().split("\n") : [];
      return { rc: r.status, stderr: r.stderr, calls };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("passes --archive-timeout=300 only to the backup call", () => {
    const r = runBackup(0);
    expect(r.rc, r.stderr).toBe(0);
    const backups = r.calls.filter((c) => c.endsWith(" backup"));
    expect(backups).toHaveLength(1);
    expect(backups[0]).toContain("--archive-timeout=300");
    expect(r.calls.filter((c) => c.includes("--archive-timeout"))).toEqual(backups);
  });

  it("creates the stanza without --archive-timeout before running backup when info reports missing stanza", () => {
    const r = runBackup(1);
    expect(r.rc, r.stderr).toBe(0);
    const stanzaIdx = r.calls.findIndex((c) => c.endsWith(" stanza-create"));
    const backupIdx = r.calls.findIndex((c) => c.endsWith(" backup"));
    expect(stanzaIdx).toBeGreaterThanOrEqual(0);
    expect(backupIdx).toBeGreaterThan(stanzaIdx);
    expect(r.calls[stanzaIdx]).not.toContain("--archive-timeout");
    expect(r.calls[backupIdx]).toContain("--archive-timeout=300");
    expect(r.calls.filter((c) => c.includes("--archive-timeout"))).toEqual([r.calls[backupIdx]]);
  });

  const count = (r: { calls: string[] }, command: string) => r.calls.filter((c) => c.endsWith(` ${command}`)).length;

  it("tries stanza-create again while the WAL push holds the lock (exit 50), then takes the backup", () => {
    const r = runBackup(1, [50, 50, 0]);
    expect(r.rc, r.stderr).toBe(0);
    expect([count(r, "stanza-create"), count(r, "backup")]).toEqual([3, 1]);
  });

  it("gives up after 60 tries with pgBackRest's own exit code and takes no backup", () => {
    const r = runBackup(3, [50]);
    expect(r.rc, r.stderr).toBe(50);
    expect(r.stderr).toContain("stanza-create failed (pgBackRest exit 50)");
    expect([count(r, "stanza-create"), count(r, "backup")]).toEqual([60, 0]);
  });

  it("does not repeat another error of stanza-create", () => {
    const r = runBackup(1, [28, 0]);
    expect(r.rc, r.stderr).toBe(28);
    expect([count(r, "stanza-create"), count(r, "backup")]).toEqual([1, 0]);
  });
});

describe.skipIf(process.env.RUN_BACKUP_DRILL !== "1")("pgBackRest restore drill", () => {
  it("restores a seeded database to a scratch instance with matching row counts", () => {
    const r = spawnSync(drill, { encoding: "utf8", timeout: 600_000, maxBuffer: 64 * 1024 * 1024 });
    const said = `${r.error ?? ""}\nexit ${r.status ?? r.signal}\n${r.stdout}\n${r.stderr}`; // without it a red run in CI says only "Command failed"
    expect(r.status, said).toBe(0);
    expect(r.stdout, said).toContain("RESTORE DRILL PASSED");
  }, 600_000);
});
