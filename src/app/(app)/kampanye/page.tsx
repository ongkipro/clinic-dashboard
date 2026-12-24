// Kampanye & Segmen (UX-19, 17:58, 19:168, PR-94; T-100): segments (non-clinical rules, consented members counted, never listed) and
// campaigns (segment, promotional template, date). Sending stays locked until the owner puts campaign_rules in force (PR-97, 0333): the blocked
// notice names who can unblock: owner / Admin Pusat get the link to that proposal, marketing is told to ask the Owner
// (marketing cannot open Kepatuhan). States: loading, empty, error, success (the forms), blocked (the gate), permission.
import { ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../auth/policy";
import { FormSection } from "../../../components/templates/form-page";
import { WorkRow } from "../../../components/templates/rows";
import { ListPage, RowList } from "../../../components/templates/templates";
import { NotActive } from "../../../components/ui/not-active";
import { BlockedState, EmptyState, LoadingList, SuccessNotice } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { whatsappSending } from "../../../lib/sending";
import { SEND_LOCKED } from "../../../modules/crm/campaigns/campaigns";
import { CampaignForm } from "../lead/forms";
import { PAGE_ROLES, loadKampanye } from "./data";
import { CampaignRow, SegmentForm } from "./forms";
import { day, rulesText, sentNotice, SKIP, STATE } from "./labels";
import { PromoRules } from "../../../components/templates/promo-rules";

export const metadata: Metadata = { title: "Kampanye & Segmen" };
const TITLE = "Kampanye & Segmen";
const ABOUT = "Kelompokkan pasien, lalu jadwalkan pesan promosi untuk mereka.";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
type SP = Record<string, string | string[] | undefined>;
// the outcome after an action's redirect (actions.ts go): a fixed map; any other value shows nothing. Presentation only.
const DONE: Record<string, string> = { dijadwalkan: "Kampanye dijadwalkan.", draf: "Kampanye dikembalikan ke draf.", dibatalkan: "Kampanye dibatalkan." };
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

async function Content({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const r = await loadKampanye();
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "kampanye", page: "/kampanye", roles: [...PAGE_ROLES] as Role[], role: r.role }} />;
  const d = r.d;
  const done = sp.ok === "terkirim" ? sentNotice(sp.q, sp.x) : typeof sp.ok === "string" && Object.hasOwn(DONE, sp.ok) ? DONE[sp.ok] : undefined;
  const locked = !d.gate.open;
  const canEvidence = d.role === "owner" || d.role === "admin_pusat";
  const segmentName = (id: string | null) => d.segments.find((s) => s.id === id)?.name ?? "sudah tidak ada";
  return (
    <ListPage pair as="section" title={TITLE} subtitle={ABOUT} state={{ kind: "rows" }} actionSlot={d.can_manage && <CampaignForm ctx={d.ctx} />}
      secondary={locked && canEvidence ? [{ label: "Baca Aturan Kampanye", href: "/kepatuhan/campaign_rules", icon: <ShieldCheck aria-hidden="true" /> }] : undefined}>
      {done && <SuccessNotice message={done} />}
      {!whatsappSending() && <NotActive>Kirim pesan WhatsApp belum aktif. Pesan kampanye hanya disimpan di antrean dan belum dikirim ke pasien.</NotActive>}
      {locked && (
        <div id="terkunci" className="min-w-0">
          <BlockedState reason={SEND_LOCKED} unblock={canEvidence ? `Baca aturannya, lalu Owner mengaktifkan dengan nama dan tanggal: ${d.gate.missing.join(", ") || "isi dan aturan pesan kampanye"}`
            : `Minta Owner mengaktifkan “Isi dan aturan pesan kampanye” di menu Kepatuhan & Pendapat Ahli.${d.can_manage ? " Segmen dan jadwal tetap bisa disiapkan" : ""}`} />
        </div>
      )}

      <FormSection stacked title="Segmen" description="Yang dihitung hanya pasien yang cocok dengan kriteria dan sekarang setuju menerima promosi. Nama pasien tidak ditampilkan."
        action={d.can_manage && <SegmentForm ctx={d.ctx} branches={d.branches} />}>
        {d.segments.length === 0 ? <EmptyState message={`Belum ada segmen.${d.can_manage ? " Mulai dengan Segmen Baru." : ""}`} /> : (
          <RowList label="Daftar segmen">
            {d.segments.map((s) => (
              <WorkRow key={s.id} name={s.name} detail={[`${s.members} pasien`, rulesText(s.rules, d.branches)].filter(Boolean).join(" · ")}
                next={d.can_manage && <SegmentForm ctx={d.ctx} branches={d.branches} segment={s} />} />
            ))}
          </RowList>
        )}
      </FormSection>

      <FormSection stacked title="Kampanye" description="Satu kampanye dikirim ke satu segmen pasien, dengan templat promosi yang sudah disetujui.">
        <PromoRules message className="-my-1" />
        {d.promoNotes.length > 0 && (
          <div role="note" aria-label="Periksa isi templat promosi" className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 p-4 text-sm">
            <p className="m-0 font-medium text-foreground">Periksa isi templat sebelum dikirim</p>
            <ul className="m-0 grid list-disc gap-1 pl-5 [overflow-wrap:anywhere]">{d.promoNotes.map((n) => <li key={n.name}>{`Templat ${n.name}: ${n.notes.join("; ")}.`}</li>)}</ul>
            <p className="m-0 text-muted-foreground">Kampanye tetap bisa dikirim. Klinik yang memutuskan dan bertanggung jawab atas isinya.</p>
          </div>
        )}
        {d.campaigns.length === 0 ? <EmptyState message={`Belum ada kampanye.${d.can_manage ? " Mulai dengan Tambah Kampanye." : ""}`} /> : (
          <RowList label="Daftar kampanye">
            {d.campaigns.map((c) => {
              const st = STATE[c.send_state] ?? STATE.draft;
              const o = c.outcomes;
              const row = {
                name: c.name, badge: <StatusBadge tone={st.tone}>{st.label}</StatusBadge>,
                detail: [c.segment_id ? `Segmen ${segmentName(c.segment_id)}` : null, c.template_name ? `Templat ${c.template_name}` : null, c.scheduled_for ? `Kirim ${day(c.scheduled_for)}` : "Belum dijadwalkan"].filter(Boolean).join(" · "),
              };
              return d.can_manage && (c.send_state === "draft" || c.send_state === "scheduled") ? (
                <CampaignRow key={[c.id, c.send_state, c.segment_id, c.template_id, c.scheduled_for].join("|")} {...row} ctx={d.ctx} campaign={c.id} state={c.send_state} locked={locked}
                  segments={d.segments} templates={d.templates} value={c} min={today()} members={d.segments.find((s) => s.id === c.segment_id)?.members ?? null} />
              ) : (
                <WorkRow key={c.id} {...row}>
                  {c.send_state === "queued" && <p className={muted}>{`Antrean pesan: ${o.queued + o.sending} menunggu · ${o.sent} terkirim · ${o.skipped} dilewati · ${o.failed} gagal${o.unknown ? ` · ${o.unknown} belum pasti` : ""}`}</p>}
                </WorkRow>
              );
            })}
          </RowList>
        )}
        {/* explains the counts of a sent campaign: shown only where those counts are */}
        {d.campaigns.some((c) => c.send_state === "queued") && (
          <p className={muted}>Antrean pesan hanya menghitung pesan yang masuk antrean. Pasien yang dilewati saat Kirim (misalnya {SKIP.cap_horizon_exceeded}) disebut sekali di pemberitahuan setelah Kirim.</p>
        )}
      </FormSection>
    </ListPage>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<SP> }) {
  // the page owns the one main landmark (as lead/page.tsx): content, permission and loading all render inside it
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={ABOUT} state={{ kind: "loading" }}><LoadingList /></ListPage>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
