// Pesan › Templat (UX-17, 19:167; T-090): the tenant's WhatsApp templates with their Meta status and category. Owner, Admin Pusat and
// marketing save neutral drafts (W-05: no diagnosis, treatment, medicine or photo; the form is a sheet from the page head) and sync from Meta
// (the mock adapter, DEC-082); the inbox roles and the auditor read. Without a connected WhatsApp Business one line says what the role can
// still do, and the sync is not offered (nothing can reach Meta).
import { Smartphone } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { PesanSepiScene } from "../../../../components/art/scenes";
import { WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle, RowList } from "../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadTemplates, TEMPLATE_READERS } from "../data";
import { SyncTemplates, TemplateForm } from "../forms";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { pageUrl } from "../../../../modules/crm/patient-page/page";
import { TEMPLATE_DRAFTS, withBookingOrigin } from "../../../../modules/messaging/template-drafts";
import { activeZone } from "../../active-zone";
import { momentAt } from "../../branch-time";
import { CATEGORY, sections, TEMPLATE_STATUS } from "../labels";
import { PromoRules } from "../../../../components/templates/promo-rules";
import { promoWarnings } from "../../../../modules/public-site/rules/promo-message";

export const metadata: Metadata = { title: "Templat WhatsApp" };
const TITLE = "Templat WhatsApp";
const ABOUT = "Teks pesan yang sudah disiapkan, untuk pengingat, balasan dan promosi.";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

async function Body() {
  const d = await loadTemplates();
  if (d.kind === "redirect") redirect(d.to);
  // no `page`: the menu gives this page to fewer roles than may read it, so a list of roles from there would be wrong
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "templat WhatsApp", roles: [...TEMPLATE_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Templat belum bisa dimuat.", retryHref: "/pesan/templat" }} />;
  const l = d.d;
  const connected = d.waba !== null;
  const tz = await activeZone();
  const { tabs, tabsLabel, secondary } = sections(d.role, "templat");
  const bookingOrigin = pageUrl("");
  const missing = TEMPLATE_DRAFTS.filter((t) => !l.templates.some((x) => x.name === t.name)).map((t) => withBookingOrigin(t, bookingOrigin)).filter((t) => !t.body.includes("<BOOKING_HOST>")); // no host set: no draft with a hole in its link
  return (
    <>
    <ListPage noun="templat" as="section" title={TITLE} subtitle={ABOUT} tabs={tabs} tabsLabel={tabsLabel} secondary={secondary?.map((x) => ({ ...x, icon: <Smartphone aria-hidden="true" /> }))}
      actionSlot={l.can_manage && connected ? <TemplateForm ctx={d.ctx} /> : undefined}
      toolbar={<>
        {!connected && <BlockedState reason="WhatsApp klinik belum terhubung" unblock={l.can_manage ? "Draf bisa dibuat setelah nomor klinik terhubung" : "Templat belum bisa dipakai"} />}
        {l.can_manage && connected && <SyncTemplates ctx={d.ctx} />}
        {l.can_manage && <PromoRules message className="basis-full" />}
        {!l.can_manage && <p className={muted}>Mode baca: templat dikelola Owner, Admin Pusat dan Marketing.</p>}
      </>}
      state={l.templates.length > 0 ? { kind: "rows" } : { kind: "empty", art: <PesanSepiScene />,
        message: l.can_manage ? connected ? "Belum ada templat. Ambil dari Meta dengan Sinkronkan dari Meta, atau buat draf." : "Belum ada templat." : "Belum ada templat." }}>
      <RowList label="Templat">
        {l.templates.map((t) => {
          const [label, tone] = TEMPLATE_STATUS[t.status] ?? TEMPLATE_STATUS.draft;
          return (
            <WorkRow key={t.id} name={t.language === "id" ? t.name : `${t.name} · ${t.language}`} badge={<StatusBadge tone={tone}>{label}</StatusBadge>}
              detail={`${CATEGORY[t.category] ?? t.category} · Diperbarui ${momentAt(t.updated_at, tz)}`}>
              <p className="m-0 whitespace-pre-line text-sm text-foreground [overflow-wrap:anywhere]">{t.body}</p>
              {t.category === "marketing" && promoWarnings(t.body).map((w) => <p key={w} className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{`Periksa sebelum dipakai. ${w}.${l.can_manage ? "" : " Beri tahu Marketing supaya diperbaiki."}`}</p>)}
            </WorkRow>
          );
        })}
      </RowList>
    </ListPage>
    {l.can_manage && connected && missing.length > 0 && (
      <SectionCard id="draf-siap" title={`Draf siap pakai (${missing.length})`} description="Pesan otomatis, panduan perawatan, dan tagihan dari Kasir memakai templat ini. Nama, isian dan kalimatnya sudah disiapkan.">
        <ul aria-label="Draf siap" className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-3 p-0 @min-[48em]:grid-cols-2">
          {missing.map((t) => (
            <li key={t.name} className="grid min-w-0 content-start justify-items-start gap-2 rounded-lg border border-border p-3">
              <span className="text-sm font-medium">{t.label}</span>
              <span className={muted}>{t.body}</span>
              <TemplateForm ctx={d.ctx} start={t} />
            </li>
          ))}
        </ul>
      </SectionCard>
    )}
    </>
  );
}

export default function TemplatPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} subtitle={ABOUT} tabs={{ label: "", items: [], place: true }} /><LoadingList rows={4} label="Memuat templat" /></>}>
        <Body />
      </Suspense>
    </main>
  );
}
