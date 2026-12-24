// The open notices of KlinikMu above every page of the clinic app (0399), for every role of the clinics they are meant for. Streams in after the
// page; a failed read shows nothing and never takes a page with it. The database answers for the clinic the connection is bound to.
import { appPool, requestContext } from "../../modules/org/context/store";
import { withTenantContext } from "../../db/rls/context";
import { openNotices } from "../../modules/vendor/notices/notices";
import { type Line, NoticeLine } from "./notice-line";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export async function PlatformNotices() {
  let rows: Line[];
  try {
    const rc = await requestContext();
    if (rc.kind === "redirect" || rc.kind === "blocked") return null;
    rows = (await withTenantContext(await appPool(), rc.active.context, (db) => openNotices(db))).map((n) => ({ ...n, starts_at: iso(n.starts_at), ends_at: iso(n.ends_at), news_at: iso(n.news_at) }));
  } catch (e) {
    console.error("shell: platform notices failed", { error: e instanceof Error ? e.name : "unknown" });
    return null;
  }
  if (rows.length === 0) return null;
  return <section aria-label="Kabar dari KlinikMu" className="mb-4 grid min-w-0 gap-2 print:hidden">{rows.map((n) => <NoticeLine key={n.id} notice={n} />)}</section>;
}
