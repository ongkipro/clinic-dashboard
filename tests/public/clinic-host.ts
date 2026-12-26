// The address of a clinic in tests without a server: the host a request must carry (DOM-1) and a database that knows the names of these clinics only.
import type { ClinicHost } from "../../src/modules/public-site/hosts";
import { clinicSiteConfig } from "../../src/modules/public-site/hosts";

export const hostOf = (slug: string) => { const c = clinicSiteConfig(); return `${slug}.${c.base}${c.port}`; };
export const originOf = (slug: string) => `http://${hostOf(slug)}`;

/** Answers site_host_resolve for `slugs` (each its own main address); every other question goes to `rest`, or throws. */
export function hostDb(slugs: readonly string[], rest?: (sql: string, args: unknown[]) => unknown, over: Partial<ClinicHost> = {}) {
  return {
    query: async (sql: string, args: unknown[] = []) => {
      if (!sql.includes("site_host_resolve")) {
        if (!rest) throw new Error("database touched");
        return rest(sql, args);
      }
      const [kind, name] = args as [string, string];
      return { rows: [{ r: kind === "sub" && slugs.includes(name)
        ? { state: "found", row: `row-${name}`, kind, hostState: "active", slug: name, serves: true, broken: false, main: { kind, name }, slot: 1, ...over }
        : { state: "not_found" } }] };
    },
  };
}
