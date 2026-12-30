// Kampanye data (UX-19; T-100). The database decides what each role reads: campaign_workspace_list for owner, Admin Pusat, marketing and the
// auditor (counts only — never a member; the gate's missing evidence only for owner / Admin Pusat, DEC-112).
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { campaignWorkspace, type Workspace } from "../../../modules/crm/campaigns/campaigns";
import { type RenderedContext, renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { templateList } from "../../../modules/messaging/inbox/inbox";
import { templateTitle } from "../../../modules/messaging/template-drafts";
import { promoWarnings } from "../../../modules/public-site/rules/promo-message";

export const PAGE_ROLES = new Set(["owner", "admin_pusat", "marketing", "auditor"]);
export type KampanyeTemplate = Workspace["templates"][number] & { body: string | null };
// promoNotes: what the promo texts of the templates offered here say against the promotion list (q-privacy-15); a warning, never a refusal
export type Kampanye = Omit<Workspace, "templates"> & { templates: KampanyeTemplate[]; ctx: RenderedContext; promoNotes: { id: string; name: string; notes: string[] }[] };

export async function loadKampanye() {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect" as const, to: rc.to };
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !PAGE_ROLES.has(c.actingRole)) return { kind: "forbidden" as const, role: c?.actingRole };
  try {
    return await withTenantContext(await appPool(), c, async (db) => {
      const w = await campaignWorkspace(db);
      // the review request goes out only from the daily scan, the same for everyone (rulebook 189; 0246 refuses it in the queue)
      const rawTemplates = w.templates.filter((t) => t.name !== "ajakan_ulasan");
      const bodies = rawTemplates.length > 0 ? new Map((await templateList(db) as { templates: { id: string; body: string }[] }).templates.map((t) => [t.id, t.body])) : new Map<string, string>();
      const templates: KampanyeTemplate[] = rawTemplates.map((t) => ({ ...t, name: templateTitle(t.name), body: bodies.get(t.id) ?? null }));
      const campaigns = w.campaigns.map((x) => ({ ...x, template_name: x.template_name && templateTitle(x.template_name) }));
      const promoNotes = templates.map((t) => ({ id: t.id, name: t.name, notes: promoWarnings(t.body ?? "") })).filter((x) => x.notes.length > 0);
      return { kind: "ok" as const, d: { ...w, campaigns, templates, promoNotes, ctx: renderedContext(c) } satisfies Kampanye };
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return { kind: "forbidden" as const, role: c.actingRole };
    throw e;
  }
}
