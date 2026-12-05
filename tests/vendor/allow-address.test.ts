// HYG-012 / GAP-27 (DEC-042 (1), DEC-141): `pnpm vendor:allow-address`, the emergency terminal command that adds one range to the
// vendor console allowlist while enforcement is on. Runs the real command as a child process against a throwaway database with the
// owner role, then the function directly as the app roles (refused). Also: the vendor console's client-address header in
// production is Traefik's overwritten x-real-ip, never a client-settable header (ipHeader).
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE } from "../../src/db/rls/context";
import { createHarness, type Harness, testClient } from "../rls/harness";

vi.mock("server-only", () => ({}));

const ROOT = join(import.meta.dirname, "../..");
const REASON = "IP kantor berubah, konsol terkunci";
const OP = ["--operator", "Rani Pemilik Platform"];
let h: Harness;

function run(args: string[], env: Record<string, string> = {}, operator = true) {
  const r = spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "src/db/vendor-allow-address.ts", ...args, ...(operator && !args.includes("--operator") ? OP : [])], {
    cwd: ROOT, encoding: "utf8" as const, env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", DATABASE_URL: h.ownerUrl(), ...env }, timeout: 60_000,
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const enforce = (on: boolean) => h.admin.query(`update vendor_console_settings set ip_enforced = $1 where id = 1`, [on]);
const ranges = async () => (await h.admin.query(`select cidr, label from vendor_ip_allowlist order by cidr`)).rows;
const log = async () => (await h.admin.query(
  `select a.acting_role, a.outcome, a.reason_code, a.detail, n.operator, n.os_user, n.db_role, n.reason
     from vendor_actions a left join vendor_action_notes n on n.action_id = a.id
    where a.action = 'vendor_allow_address' order by a.seq`)).rows;

beforeAll(async () => {
  h = await createHarness();
}, 300_000);
afterAll(async () => {
  await h?.close();
});

describe("vendor:allow-address (HYG-012)", { timeout: 60_000 }, () => {
  it("refuses while enforcement is off (nobody is locked out), and logs it with the OS user and reason", async () => {
    await enforce(false);
    const r = run(["203.0.113.7", "--reason", REASON]);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/sedang mati/);
    expect(await ranges()).toEqual([]);
    const rows = await log();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ acting_role: "service:terminal", outcome: "denied", reason_code: "enforcement_off", detail: "203.0.113.7/32", reason: REASON, operator: "Rani Pemilik Platform" });
    expect(rows[0].os_user).toMatch(/^[A-Za-z0-9._-]{1,64}$/);
    const owner = testClient({ connectionString: h.ownerUrl() });
    await owner.connect();
    expect(rows[0].db_role).toBe((await owner.query(`select session_user u`)).rows[0].u); // the database role that ran it
    await owner.end();
  });

  it("validates the range: 0.0.0.0/0, ::/0, wider than /16 or /32, host bits, garbage; a short reason; usage", async () => {
    await enforce(true);
    const cases: [string[], RegExp, string | null][] = [
      [["0.0.0.0/0", "--reason", REASON], /terlalu luas/, "range_too_wide"],
      [["::/0", "--reason", REASON], /terlalu luas/, "range_too_wide"],
      [["10.0.0.0/8", "--reason", REASON], /terlalu luas/, "range_too_wide"],
      [["2001:db8::/31", "--reason", REASON], /terlalu luas/, "range_too_wide"],
      [["203.0.113.7/24", "--reason", REASON], /tidak valid/, "invalid_input"], // host bits set: not a CIDR
      [["bukan-alamat", "--reason", REASON], /tidak valid/, "invalid_input"],
      [["203.0.113.0/24", "--reason", "pendek"], /tidak valid/, "invalid_input"],
      [["203.0.113.0/24", "--reason", "x".repeat(501)], /tidak valid/, "invalid_input"],
      [["203.0.113.0/24", "--reason", REASON, "--operator", "R"], /tidak valid/, "invalid_input"], // operator too short
      [["::ffff:0.0.0.0/96", "--reason", REASON], /terlalu luas/, "range_too_wide"], // mapped → 0.0.0.0/0
      [["203.0.113.0/24"], /Pakai:/, null],
      [["--reason", REASON], /Pakai:/, null],
    ];
    const before = (await log()).length;
    for (const [args, msg] of cases) {
      const r = run(args);
      expect(r.code, `${args.join(" ")}: ${r.out}`).not.toBe(0);
      expect(r.out).toMatch(msg);
    }
    expect(await ranges()).toEqual([]);
    const rows = (await log()).slice(before);
    expect(rows.map((x) => x.reason_code)).toEqual(cases.filter((c) => c[2]).map((c) => c[2]));
    expect(rows.every((x) => x.outcome === "denied")).toBe(true);
    // A too-short or too-long reason or operator is logged without a note (nothing invalid is stored); a valid one is.
    expect(rows.filter((x) => x.reason === null)).toHaveLength(3);
    // without --operator the command does not run at all (usage), and nothing reaches the database
    const n = (await log()).length;
    const r = run(["203.0.113.0/24", "--reason", REASON], {}, false);
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/--operator/);
    expect((await log()).length).toBe(n);
  });

  it("adds one range while enforcement is on; the same range again is a logged no-op; it never removes or switches anything", async () => {
    await enforce(true);
    await h.admin.query(`insert into vendor_ip_allowlist (cidr, label) values ('198.51.100.0/24', 'Kantor lama')`);
    const r = run(["2001:db8:1234::/48", "--reason", REASON, "--label", "Rumah Rani"]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/ditambahkan/);
    const again = run(["2001:db8:1234::/48", "--reason", REASON]);
    expect(again.code, again.out).toBe(0);
    expect(again.out).toMatch(/sudah ada/);
    expect(run(["203.0.113.9", "--reason", REASON]).code).toBe(0); // a bare address is one host (/32)
    expect(await ranges()).toEqual([
      { cidr: "198.51.100.0/24", label: "Kantor lama" },
      { cidr: "2001:db8:1234::/48", label: "Rumah Rani" },
      { cidr: "203.0.113.9/32", label: "Darurat terminal" },
    ]);
    expect((await h.admin.query(`select ip_enforced from vendor_console_settings`)).rows[0].ip_enforced).toBe(true);
    expect((await log()).slice(-3).map((x) => [x.outcome, x.reason_code, x.detail])).toEqual([
      ["success", "added", "2001:db8:1234::/48"], ["success", "already_present", "2001:db8:1234::/48"], ["success", "added", "203.0.113.9/32"],
    ]);
    // the reason is kept in the append-only note
    await expect(h.admin.query(`update vendor_action_notes set reason = 'diubah sesudahnya'`)).rejects.toMatchObject({ code: "42501" });
    await expect(h.admin.query(`delete from vendor_action_notes`)).rejects.toMatchObject({ code: "42501" });
  });

  it("the runbook form (container user `node`) records the named operator next to the OS user", async () => {
    await enforce(true);
    const r = run(["203.0.113.60", "--reason", REASON], {}, false);
    expect(r.code).toBe(2);
    const ok = run(["203.0.113.60", "--reason", REASON, "--operator", "  Budi Operator Darurat "], {}, false);
    expect(ok.code, ok.out).toBe(0);
    const last = (await log()).at(-1)!;
    expect(last).toMatchObject({ operator: "Budi Operator Darurat", reason_code: "added" });
    expect(last.os_user).toMatch(/^[A-Za-z0-9._-]{1,64}$/); // whatever the process user is (node in the image)
  });

  it("an IPv4-mapped IPv6 range is stored as IPv4, so enforcement (vendor_ip_norm) actually matches it", async () => {
    await enforce(true);
    const r = run(["::ffff:203.0.113.70", "--reason", REASON]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("(203.0.113.70/32)");
    const r2 = run(["::ffff:198.18.0.0/112", "--reason", REASON]);
    expect(r2.code, r2.out).toBe(0);
    const cidrs = (await ranges()).map((x) => x.cidr);
    expect(cidrs).toEqual(expect.arrayContaining(["203.0.113.70/32", "198.18.0.0/16"]));
    expect(cidrs.some((c) => c.startsWith("::ffff:"))).toBe(false);
    // the same range written either way is one entry
    expect(run(["203.0.113.70/32", "--reason", REASON]).out).toMatch(/sudah ada/);
    const allowed = async (ip: string) => (await h.admin.query(`select vendor_ip_allowed($1) ok`, [ip])).rows[0].ok;
    expect(await allowed("203.0.113.70")).toBe(true);
    expect(await allowed("::ffff:203.0.113.70")).toBe(true);
    expect(await allowed("198.18.200.1")).toBe(true);
    expect(await allowed("203.0.113.71")).toBe(false);
  });

  it("only the owner role can run it: clinic_app, clinic_auth and clinic_vendor are refused (no EXECUTE, no table access)", async () => {
    await enforce(true);
    for (const group of [APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE]) {
      const c = testClient({ connectionString: h.urlAs(await h.createLoginRole("", [group])) });
      await c.connect();
      try {
        await expect(c.query(`select vendor_allow_address('203.0.113.50/32', 'Darurat', 'rani', 'Rani', $1)`, [REASON]), group).rejects.toMatchObject({ code: "42501" });
        await expect(c.query(`select 1 from vendor_action_notes`), group).rejects.toMatchObject({ code: "42501" });
      } finally {
        await c.end();
      }
      const r = run(["203.0.113.50/32", "--reason", REASON], { DATABASE_URL: h.urlAs(await h.createLoginRole("", [group])) });
      expect(r.code, r.out).toBe(1);
      expect(r.out).toMatch(/peran migrasi/);
    }
    expect((await ranges()).map((x) => x.cidr)).not.toContain("203.0.113.50/32");
    const r = await h.admin.query(
      `select has_function_privilege(g, 'public.vendor_allow_address(text, text, text, text, text)', 'EXECUTE') x from unnest($1::text[]) g`,
      [[APP_GROUP_ROLE, AUTH_GROUP_ROLE, VENDOR_GROUP_ROLE, "clinic_operator"]]);
    expect(r.rows.map((x) => x.x)).toEqual([false, false, false, false]);
    expect((await h.admin.query(`select prosecdef from pg_proc where proname = 'vendor_allow_address'`)).rows[0].prosecdef).toBe(false);
  });
});

describe("vendor console client address source (HYG-012 IP trust)", () => {
  const saved = { ...process.env };
  const header = async (env: Record<string, string | undefined>) => {
    process.env = { ...saved, ...env };
    try {
      return (await import("../../src/app/vendor/_lib/server")).ipHeader();
    } finally {
      process.env = saved;
    }
  };
  it("production reads Traefik's x-real-ip whatever TRUSTED_IP_HEADER says (a client could send cf-connecting-ip or x-forwarded-for straight to the origin)", async () => {
    for (const t of ["cf-connecting-ip", "x-forwarded-for", "x-real-ip", undefined]) {
      expect(await header({ NODE_ENV: "production", DEPLOY_ENV: "production", TRUSTED_IP_HEADER: t })).toBe("x-real-ip");
      expect(await header({ NODE_ENV: "production", DEPLOY_ENV: undefined, TRUSTED_IP_HEADER: t })).toBe("x-real-ip");
    }
  });
  it("every vendor client-address read goes through ipHeader() (no direct TRUSTED_IP_HEADER / x-real-ip / cf-connecting-ip read)", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const files = (readdirSync(join(ROOT, "src/app/vendor"), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
    const direct = files.filter((f) => f !== join("_lib", "server.ts")
      && /TRUSTED_IP_HEADER|x-real-ip|cf-connecting-ip|x-forwarded-for/i.test(readFileSync(join(ROOT, "src/app/vendor", f), "utf8")));
    expect(direct).toEqual([]);
    const server = readFileSync(join(ROOT, "src/app/vendor/_lib/server.ts"), "utf8");
    expect(server).toContain("ipAddressHeaders: [ipHeader()]");
    expect(server.match(/process\.env\.TRUSTED_IP_HEADER|e\.TRUSTED_IP_HEADER/g)).toHaveLength(1); // only inside ipHeader()
    expect(readFileSync(join(ROOT, "src/app/vendor/api/console/[action]/route.ts"), "utf8")).toContain("request.headers.get(ipHeader())");
    // the Dockerfile ships the command next to vendor-bootstrap.ts (its imports: ./migrate.ts, pg, node built-ins — all in the image)
    expect(readFileSync(join(ROOT, "Dockerfile"), "utf8")).toContain("COPY src/db/vendor-allow-address.ts ./migrate/src/db/vendor-allow-address.ts");
  });
  it("demo is treated as production (x-real-ip); envOf normalises DEPLOY_ENV", async () => {
    expect(await header({ NODE_ENV: "production", DEPLOY_ENV: "demo", TRUSTED_IP_HEADER: "cf-connecting-ip" })).toBe("x-real-ip");
  });
  it("staging (all hosts behind Cloudflare, OD-I9) and local runs keep the configured header; a malformed name still throws", async () => {
    expect(await header({ NODE_ENV: "production", DEPLOY_ENV: "staging", TRUSTED_IP_HEADER: "cf-connecting-ip" })).toBe("cf-connecting-ip");
    expect(await header({ NODE_ENV: "test", TRUSTED_IP_HEADER: "x-forwarded-for" })).toBe("x-forwarded-for");
    expect(await header({ NODE_ENV: "test", TRUSTED_IP_HEADER: undefined })).toBe("x-real-ip");
    await expect(header({ NODE_ENV: "test", TRUSTED_IP_HEADER: "bad header" })).rejects.toThrow(/header name/);
  });
});
