// Pesan › Templat (UX-17, 19:167; T-090): the tenant's WhatsApp templates with their Meta status and category. Owner, Admin Pusat and
// marketing save neutral drafts (W-05: no diagnosis, treatment, medicine or photo) and sync from Meta (the mock adapter, DEC-082); the
// inbox roles and the auditor read. The section bar sits under the title (C-13), the list before the draft form; without a connected
// WhatsApp Business the page says so and the sync is disabled (nothing can reach Meta).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadTemplates } from "../data";
import { SyncTemplates, TemplateForms } from "../forms";
import { CATEGORY, SEGMENTS, TEMPLATE_STATUS, when } from "../labels";

export const metadata: Metadata = { title: "Templat WhatsApp — Clinic Dashboard" };
const TITLE = "Templat WhatsApp";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

async function Body() {
  const d = await loadTemplates();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "templat WhatsApp" }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Templat belum bisa dimuat.", retryHref: "/pesan/templat" }} />;
  const l = d.d;
  const segs = SEGMENTS(d.role, "templat");
  const connected = d.waba !== null;
  return (
    <ListPage as="section" title={TITLE} state={{ kind: "rows" }}>
      {segs.length > 1 && <LinkTabs as="nav" label="Bagian Pesan" ariaCurrent="page" items={segs} />}
      {!connected && (
        <p role="status" className="m-0 max-w-3xl rounded-[var(--radius-field)] bg-[var(--warning-soft)] px-3 py-2 text-sm text-[var(--warning)]">
          WhatsApp Business belum terhubung: templat belum bisa diajukan atau disinkronkan ke Meta. Draf tetap bisa disimpan.
        </p>
      )}
      {l.can_manage && <SyncTemplates ctx={d.ctx} connected={connected} />}
      {!l.can_manage && <p className={muted}>Mode baca: templat dikelola Owner, Admin Pusat dan Marketing.</p>}
      {l.templates.length === 0
        ? <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">
            {l.can_manage ? "Belum ada templat. Sinkronkan dari Meta atau buat draf di bawah." : "Belum ada templat."}</p>
        : (
          <ul aria-label="Templat" className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
            {l.templates.map((t) => (
              <li key={t.id} id={`templat-${t.id}`} className="grid min-w-0 gap-1 px-4 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="min-w-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{`${t.name} · ${t.language}`}</span>
                  <StatusBadge tone={(TEMPLATE_STATUS[t.status] ?? TEMPLATE_STATUS.draft)[1]}>{(TEMPLATE_STATUS[t.status] ?? TEMPLATE_STATUS.draft)[0]}</StatusBadge>
                </div>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[CATEGORY[t.category] ?? t.category, `Diperbarui ${when(t.updated_at)}`].join(" · ")}</span>
                <span className="text-sm text-foreground [overflow-wrap:anywhere]">{t.body}</span>
              </li>
            ))}
          </ul>
        )}
      {l.can_manage && <TemplateForms ctx={d.ctx} />}
    </ListPage>
  );
}

export default function TemplatPage() {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} label="Memuat templat" /></>}>
        <Body />
      </Suspense>
    </main>
  );
}
