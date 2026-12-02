// Lead & Pipeline (UX-18, 17:171, 19:164, PR-29; T-092): segments Lead · Tindak Lanjut (T-093) · Kampanye; the leads by stage (Terbuka,
// Baru … Hilang) and scope (Semua, Milikku, Belum Ditugaskan) with source, campaign, branch, assignee and the first-response SLA. Central CS,
// BC (own), manager work it; owner reads; marketing and the auditor read masked (DEC-104). Tindak Lanjut (PR-30, DEC-105): the follow-up
// queue by due date (Semua terbuka, Jatuh tempo hari ini, Terlambat) and scope; central CS, manager and BC close, postpone, skip or take tasks.
// The segment bar sits directly under the title on every segment and state (C-13), so a long list never pushes it out of reach.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle, Row, RowList } from "../../../components/templates/templates";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { LoadingList, SuccessNotice } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { FollowupRow, FollowupScope } from "../../../modules/crm/followups/followups";
import { PROFILE_READERS } from "../../../modules/patients/profile";
import { Empty } from "../jadwal/daftar/view";
import { REASON as RULE } from "../pasienku/model";
import { loadCampaigns, loadFollowups, loadLeads } from "./data";
import { CampaignForm, CreateLeadForm, FollowupActions } from "./forms";
import { addDays, CHANNEL, dayText, FU_DONE, FU_VIEWS, SCOPE_FILTERS, SEGMENTS, SOURCE, STAGE, STAGE_FILTERS, when } from "./labels";

export const metadata: Metadata = { title: "Lead & Pipeline — Clinic Dashboard" };
const TITLE = "Lead & Pipeline";
const FU_TITLE = "Tindak Lanjut";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const panel = "grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const plainLink = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";
const STAGES = new Set(STAGE_FILTERS.map(([k]) => k as string));
const SCOPES = new Set(SCOPE_FILTERS.map(([k]) => k as string));
type SP = Record<string, string | string[] | undefined>;

function SegmentBar({ segment }: { segment: string }) {
  return <LinkTabs as="nav" label="Bagian Lead" ariaCurrent="page" items={SEGMENTS(segment)} />;
}

async function Leads({ sp }: { sp: SP }) {
  const stage = typeof sp.tahap === "string" && STAGES.has(sp.tahap) ? sp.tahap : "open";
  const scope = typeof sp.lingkup === "string" && SCOPES.has(sp.lingkup) ? sp.lingkup : "all";
  const d = await loadLeads(stage, scope);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "lead" }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Lead belum bisa dimuat.", retryHref: "/lead" }} />;
  const l = d.d;
  const q = (k: string, v: string) => { const o = new URLSearchParams({ tahap: stage, lingkup: scope, [k]: v }); return `/lead?${o.toString()}`; };
  // every stage chip carries its count (0 included): Terbuka = the open stages, Semua = all
  const n = (k: string) => Number(l.counts[k as keyof typeof l.counts] ?? 0);
  const total = (ks: readonly string[]) => ks.reduce((a, k) => a + n(k), 0);
  const chips = STAGE_FILTERS.map(([k, label]) => ({ label, count: k === "open" ? total(["new", "contacted", "booked", "arrived"]) : k === "all" ? total(Object.keys(STAGE)) : n(k),
    href: q("tahap", k), active: stage === k }));
  const filtered = stage !== "open" || scope !== "all";
  const campaigns = (d.campaigns?.campaigns ?? []).filter((c) => c.active).map((c) => ({ id: c.id, name: c.name }));
  return (
    <ListPage as="section" title={TITLE} state={{ kind: "rows" }}>
      <SegmentBar segment="lead" />
      <LinkTabs as="nav" label="Tahap" ariaCurrent="page" items={chips} />
      <LinkTabs
        as="nav"
        label="Lingkup"
        variant="pills"
        ariaCurrent="page"
        items={SCOPE_FILTERS.map(([k, label]) => ({ label, href: q("lingkup", k), active: scope === k }))}
      />
      {l.can_write && <CreateLeadForm ctx={d.ctx} campaigns={campaigns} />}
      {(l.role === "marketing" || l.role === "auditor") && <p className={muted}>Mode baca: identitas tampil hanya bila diizinkan (persetujuan promosi untuk Marketing).</p>}
      {l.role === "owner" && <p className={muted}>Mode baca: Owner melihat pipeline tanpa mengubahnya.</p>}
      {l.leads.length === 0 && (filtered
        ? <Empty message="Tidak ada lead untuk filter ini." action={{ label: "Hapus Filter", href: "/lead" }} />
        : <Empty message={l.can_write ? "Belum ada lead. Tambahkan lead dari Pesan atau dengan Tambah Lead." : "Belum ada lead."} />)}
      {l.leads.length > 0 && (
        <RowList label="Lead">
          {l.leads.map((x) => (
            <Row key={x.id} href={`/lead/${x.id}`} title={x.patient_name ?? x.contact_name ?? `Lead ${SOURCE[x.source] ?? x.source} · ${when(x.created_at)}`}
              subtitle={[SOURCE[x.source] ?? x.source, x.campaign_name, x.branch_name ?? "Belum diarahkan ke cabang", x.assignee_name ? `Ditangani ${x.assignee_name}` : "Belum ditugaskan",
                `Dibuat ${when(x.created_at)}`].filter(Boolean).join(" · ")}>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <StatusBadge tone={(STAGE[x.stage] ?? STAGE.new)[1]}>{(STAGE[x.stage] ?? STAGE.new)[0]}</StatusBadge>
                {x.consent_masked && !x.patient_name && !x.contact_name && <StatusBadge tone="neutral">Kontak tersembunyi</StatusBadge>}
                {x.sla_overdue && <StatusBadge tone="danger">{`Lewat ${x.sla_minutes} menit tanpa respons`}</StatusBadge>}
                {x.response_minutes != null && <span className="text-xs text-muted-foreground">{`Respons ${x.response_minutes < 1 ? "< 1" : x.response_minutes} menit`}</span>}
              </div>
            </Row>
          ))}
        </RowList>
      )}
    </ListPage>
  );
}

async function Campaigns() {
  const d = await loadCampaigns();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "kampanye" }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Kampanye belum bisa dimuat.", retryHref: "/lead?segmen=kampanye" }} />;
  const l = d.d;
  return (
    <ListPage as="section" title={TITLE} state={{ kind: "rows" }}>
      <SegmentBar segment="kampanye" />
      {l.can_manage && <CampaignForm ctx={d.ctx} />}
      {!l.can_manage && <p className={muted}>Mode baca: kampanye dikelola Owner, Admin Pusat dan Marketing.</p>}
      {l.campaigns.length === 0 && <Empty message="Belum ada kampanye." />}
      {l.campaigns.length > 0 && (
        <ul aria-label="Kampanye" className="m-0 grid min-w-0 list-none gap-2 p-0">
          {l.campaigns.map((c) => (
            <li key={c.id} className={panel}>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <p className="m-0 min-w-0 font-semibold [overflow-wrap:anywhere]">{c.name}</p>
                <StatusBadge tone={c.active ? "success" : "locked"}>{c.active ? "Aktif" : "Nonaktif"}</StatusBadge>
              </div>
              <p className={muted}>{[c.code, CHANNEL[c.channel] ?? c.channel, `${c.leads} lead`].join(" · ")}</p>
            </li>
          ))}
        </ul>
      )}
      {l.campaigns.length > 0 && <p className={muted}>Jadwalkan kampanye ke segmen pasien di <Link href="/kampanye" className="font-semibold text-[var(--tint)]">Kampanye & Segmen</Link>.</p>}
    </ListPage>
  );
}

// Tindak Lanjut (PR-30; T-093, DEC-105): followup_list by view (all open, due today, overdue) and scope; the reader decides the rows per role
// (BC its own BC queue, manager its branch, finance receivables, marketing dormant). Rows name the reason and the due date; "Buka Pasien" opens
// the profile for the roles that read one. Writers (central CS, manager, BC) close, postpone, skip, take or release each task.
async function FollowUps({ sp }: { sp: SP }) {
  const view = FU_VIEWS.find(([k]) => k === sp.tampilan) ?? FU_VIEWS[0];
  const scope = (typeof sp.lingkup === "string" && SCOPES.has(sp.lingkup) ? sp.lingkup : "all") as FollowupScope;
  const d = await loadFollowups(view[2], scope);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={FU_TITLE} state={{ kind: "permission", object: "tindak lanjut" }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={FU_TITLE} state={{ kind: "error", message: "Tindak lanjut belum bisa dimuat.", retryHref: "/lead?segmen=tindak-lanjut" }} />;
  const l = d.d;
  const q = (k: string, v: string) => `/lead?${new URLSearchParams({ segmen: "tindak-lanjut", tampilan: view[0], lingkup: scope, [k]: v })}`;
  const rows = l.followups;
  const filtered = view[0] !== "terbuka" || scope !== "all";
  const done = typeof sp.ok === "string" && Object.hasOwn(FU_DONE, sp.ok) ? FU_DONE[sp.ok] : undefined;
  const opens = (PROFILE_READERS as readonly string[]).includes(l.role);
  // lazy: the Tunda bounds use the Jakarta date of the reader's clock; a WITA/WIT branch near midnight may be a day off, and the database
  // re-checks the bound in the branch's own date (followup_update) and the refusal says why. Upgrade: the branch date in followup_json.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(l.now));
  const reason = (f: FollowupRow) => RULE[f.rule_code as keyof typeof RULE] ?? "Tindak lanjut";
  const who = (f: FollowupRow) => (f.patient_name ? `${f.patient_name}${f.patient_mrn ? ` · ${f.patient_mrn}` : ""}` : f.patient_mrn ? `Pasien ${f.patient_mrn}` : "Kontak tersembunyi");
  return (
    <ListPage as="section" title={FU_TITLE} state={{ kind: "rows" }}>
      <SegmentBar segment="tindak-lanjut" />
      {done && <SuccessNotice message={done} />}
      <LinkTabs as="nav" label="Tampilan tindak lanjut" ariaCurrent="page" items={FU_VIEWS.map(([k, label]) => ({ label, href: q("tampilan", k), active: view[0] === k }))} />
      {l.can_write && <LinkTabs as="nav" label="Lingkup" variant="pills" ariaCurrent="page" items={SCOPE_FILTERS.map(([k, label]) => ({ label, href: q("lingkup", k), active: scope === k }))} />}
      {!l.can_write && <p className={muted}>Mode baca: tindak lanjut dikerjakan CS Pusat, manajer dan BC.</p>}
      {rows.length === 0 && (filtered
        ? <Empty message="Tidak ada tindak lanjut untuk filter ini." action={{ label: "Hapus Filter", href: "/lead?segmen=tindak-lanjut" }} />
        : <Empty message="Belum ada tindak lanjut terbuka. Tugas dibuat otomatis dari kontrol, paket, piutang, tidak datang dan survei." />)}
      {rows.length > 0 && (
        <ul aria-label="Tindak lanjut" className="m-0 grid min-w-0 list-none gap-2 p-0">
          {rows.map((f) => (
            <li key={f.id} className={panel}>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{who(f)}</span>
                {f.overdue ? <StatusBadge tone="danger">Terlambat</StatusBadge> : f.due_today ? <StatusBadge tone="warning">Hari ini</StatusBadge> : null}
                {f.promo_blocked && <StatusBadge tone="neutral">Tidak ada persetujuan promosi</StatusBadge>}
              </div>
              <p className={muted}>{[reason(f), `jatuh tempo ${dayText(f.due_on)}`, f.snooze_count > 0 ? `ditunda ${f.snooze_count}×` : null, f.branch_name,
                f.assignee_name ? `Ditangani ${f.assignee_name}` : "Belum ditugaskan"].filter(Boolean).join(" · ")}</p>
              {opens && f.patient_id && !f.consent_masked && (
                <Link href={`/pasien/${f.patient_id}`} className={`${plainLink} justify-self-start`}>Buka Pasien<span className="sr-only">{` ${who(f)}`}</span></Link>
              )}
              {l.can_write && d.staffId && (
                <FollowupActions key={`${f.due_on}|${f.assignee_staff_id ?? ""}`} ctx={d.ctx} id={f.id} label={who(f)} me={d.staffId}
                  assignee={f.assignee_staff_id} snoozeMin={addDays(f.due_on > today ? f.due_on : today, 1)} snoozeMax={addDays(today, 90)} view={view[0]} scope={scope} />
              )}
            </li>
          ))}
        </ul>
      )}
      {rows.length >= 200 && <p role="status" className={muted}>Menampilkan 200 tugas pertama. Pakai filter untuk mempersempit daftar.</p>}
    </ListPage>
  );
}

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  if (sp.segmen === "kampanye") return <Campaigns />;
  if (sp.segmen === "tindak-lanjut") return <FollowUps sp={sp} />;
  return <Leads sp={sp} />;
}

export default function LeadPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={5} label="Memuat lead" /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
