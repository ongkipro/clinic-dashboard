// The galleries under src/app/(dev) are exempt from the isolation gate (surfaces.ts EXEMPT) because they hold sample data and do not exist in
// production. This is the refusal behind that reason: every page of the folder answers not-found there, and none of them can read a clinic's row.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveRequest } from "../../src/lib/hosts";
import { EXEMPT } from "./surfaces";

const DEV = join(import.meta.dirname, "../../src/app/(dev)");
const files = readdirSync(DEV, { recursive: true, encoding: "utf8" });
const pages = files.filter((f) => /(^|\/)page\.tsx$/.test(f));

describe("development routes", () => {
  it("the folder holds pages only under /dev, each with its exemption, and no action or handler", () => {
    expect(pages.map((f) => `/${f.replace(/\/page\.tsx$/, "")}`).sort()).toEqual(EXEMPT.filter((e) => e.id.startsWith("/dev/")).map((e) => e.id).sort());
    expect(files.filter((f) => /(^|\/)route\.tsx?$/.test(f) || (/\.tsx?$/.test(f) && /^\s*["']use server["']/m.test(readFileSync(join(DEV, f), "utf8"))))).toEqual([]);
  });
  // The host router refuses /dev on every host in production (src/lib/hosts.ts); the page itself refuses too, before it does anything else.
  it.each(["/dev", ...pages.map((f) => `/${f.replace(/\/page\.tsx$/, "")}`)])("%s is refused in production on every host", (path) => {
    const hosts = { app: "app.klinik.test", booking: "booking.klinik.test", vendor: "vendor.klinik.test", site: "situs.klinik.test" };
    for (const host of Object.values(hosts)) expect(resolveRequest(hosts, host, path, true).allow, host).toBe(false);
  });
  it.each(pages)("%s answers not-found first of all in production", (f) => {
    const src = readFileSync(join(DEV, f), "utf8");
    expect(src).toMatch(/export default (?:async )?function \w+\([^\n]*\) \{\s*(?:\/\/[^\n]*\s*)*if \(process\.env\.NODE_ENV === "production"\) notFound\(\);/);
    expect(src).toMatch(/import \{[^}]*\bnotFound\b[^}]*\} from "next\/navigation"/);
  });
  it.each(files.filter((f) => /\.tsx?$/.test(f)))("%s reads no database, session or module of a clinic", (f) => {
    expect(readFileSync(join(DEV, f), "utf8")).not.toMatch(/from "[^"]*(\/modules\/|\/db\/|\/auth\/|request-context|_lib\/server)|server-only/);
  });
});
