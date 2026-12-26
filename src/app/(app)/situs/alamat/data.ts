// Situs Klinik › Alamat Situs (DOM-1 to DOM-7, drizzle/0426): who opens it, the present address and the clinic's own domains. The database checks the
// roles again (site_domain_*): Owner and Admin Pusat act, Marketing reads and may choose the subdomain before the first publication.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { qrToSvgPath, type QrSvg } from "../../../(auth)/aktifkan-2fa/qr";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { clinicSiteConfig, mainOrigin, type SiteDomainAdapter } from "../../../../modules/public-site/hosts";
import { domainView, type DomainRow } from "../../../../modules/public-site/domains/db";
import { loadSitus } from "../data";
import type { SitusOk } from "../frame";

export type AddressPage = {
  d: SitusOk;
  base: string; // "klinikmu.id"
  target: string;
  mode: SiteDomainAdapter;
  manages: boolean;
  publishedOnce: boolean;
  slug: string | null;
  sub: string | null; // the address of the subdomain, which always works
  qr: QrSvg | null;
  domains: { domain: string; rows: DomainRow[] }[];
  past: DomainRow[];
};

export async function loadAddress(): Promise<Exclude<Awaited<ReturnType<typeof loadSitus>>, { kind: "ok" }> | { kind: "ok"; p: AddressPage }> {
  const d = await loadSitus();
  if (d.kind !== "ok") return d;
  if (!d.canEdit) return { kind: "forbidden", role: d.role }; // the facility head reviews texts, nothing about the address
  const rc = await requestContext();
  if (rc.kind !== "ok") return rc.kind === "redirect" ? rc : { kind: "forbidden" };
  const v = await withTenantContext(await appPool(), rc.active.context, (db) => domainView(db));
  const c = clinicSiteConfig();
  const groups = new Map<string, DomainRow[]>();
  for (const r of v.rows) if (r.state !== "removed") groups.set(r.domain, [...(groups.get(r.domain) ?? []), r]);
  return { kind: "ok", p: {
    d, base: `${c.base}${c.port}`, target: c.cnameTarget ?? `cname.${c.base}`, mode: c.adapter, manages: d.role === "owner" || d.role === "admin_pusat",
    publishedOnce: v.published_once, slug: v.slug, sub: v.slug ? mainOrigin({ kind: "sub", name: v.slug }) : null,
    qr: d.address ? qrToSvgPath(d.address) : null,
    domains: [...groups].map(([domain, rows]) => ({ domain, rows })), past: v.rows.filter((r) => r.state === "removed"),
  } };
}
