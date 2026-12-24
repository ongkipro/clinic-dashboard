// The list side of /lead (UX-18, 17:171, 19:164, PR-29; T-092), one address for three lists: Lead, Tindak Lanjut (T-093) and Kampanye (?segmen=).
// Lead stands beside the open lead from t4 (../layout.tsx); the other two have no record of their own and fill the page.
// the leads by stage (Terbuka, Baru … Hilang) and scope (Semua, Milikku, Belum Ditugaskan) with source, campaign, branch, assignee and the first-response SLA. Central CS,
// BC (own), manager work it; owner reads; marketing and the auditor read masked (DEC-104). Tindak Lanjut (PR-30, DEC-105): the follow-up
// queue by due date (Semua terbuka, Jatuh tempo hari ini, Terlambat) and scope; central CS, manager and BC close, postpone, skip or take tasks.
// No second bar under the shared tabs: a role whose menu has no Tindak Lanjut or Kampanye gets a link to it in the header of Lead (for
// marketing one link, so it stays in sight on a phone), and those lists then link back.
import { CalendarClock, CalendarPlus, ListChecks, Megaphone, PhoneCall } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { menuFor } from "../../../../components/shell/nav";
import { BeresScene, PesanSepiScene } from "../../../../components/art/scenes";
import { type DataColumn, UntilTier } from "../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { FollowupRow, FollowupRule, FollowupScope } from "../../../../modules/crm/followups/followups";
import type { LeadRow } from "../../../../modules/crm/leads/leads";
import { PROFILE_READERS } from "../../../../modules/patients/profile";
import { PAGE_ROLES as KAMPANYE_ROLES } from "../../kampanye/data";
import { REASON as RULE } from "../../pasienku/model";
import { CAMPAIGN_READERS, FOLLOWUP_RULES, LEAD_READERS, leadFilter, loadCampaigns, loadFollowups, loadLeads } from "../data";
import { Choice } from "../choice";
import { CampaignForm, CreateLeadForm, FollowupItem } from "../forms";
import { addDays, answered, CALL_FILTERS, CHANNEL, CONTACT_RESULT, dayText, FU_DONE, FU_VIEWS, SCOPE_FILTERS, SOURCE, STAGE, STAGE_FILTERS, when } from "../labels";

const TITLE = "Lead & Pipeline";
const FU_TITLE = "Tindak Lanjut";
const CAMPAIGN_TITLE = "Kampanye Lead";
const BACK = { label: TITLE, href: "/lead" };
const ABOUT = "Calon pasien dari semua sumber, sampai datang dan bayar.";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
// what the list holds for a role that does not read every open task, so "nothing here" is not read as "nothing in the clinic"
const FU_ONLY: Record<string, string> = { marketing: " Yang tampil di sini hanya pasien yang lama tidak datang.", finance: " Yang tampil di sini hanya sisa tagihan dan cicilan tertahan." };
const FU_NONE: Record<string, string> = {
  marketing: "Belum ada pasien lama tidak datang yang perlu dihubungi. Tugas dibuat otomatis.", finance: "Belum ada tindak lanjut tagihan yang terbuka. Tugas dibuat otomatis.",
  bc: "Belum ada tindak lanjut terbuka untuk BC. Tugas dibuat otomatis dari kontrol, paket, rencana perawatan, perawatan ulang dan produk yang hampir habis.",
};
const SCOPES = new Set(SCOPE_FILTERS.map(([k]) => k as string));
type SP = Record<string, string | string[] | undefined>;

const scopeText = (k: string) => SCOPE_FILTERS.find(([x]) => x === k)?.[1] ?? k;
const inMenu = (role: string, id: string) => menuFor(role as Role).some((g) => g.pages.some((p) => p.id === id));
// Leads to call today or already late stand in the header with their number, since the stages fold into one button beside an open lead.
const callsOf = (calls: { today: number; late: number }, stage: string) => CALL_FILTERS.map(([k, label]) => ({ k, label, n: Number(k === "call_today" ? calls.today : calls.late) }))
  .filter((x) => x.n > 0 && x.k !== stage).map((x) => ({ label: `${x.label} (${x.n})`, href: `/lead?tahap=${x.k}`, icon: <PhoneCall aria-hidden="true" /> }));
const linksOf = (role: string) => [
  ...(inMenu(role, "tindak-lanjut") ? [] : [{ label: FU_TITLE, href: "/lead?segmen=tindak-lanjut", icon: <ListChecks aria-hidden="true" /> }]),
  ...(inMenu(role, "kampanye") ? [] : [{ label: "Kampanye", href: "/lead?segmen=kampanye", icon: <Megaphone aria-hidden="true" /> }]),
];

// One choice inside the "Filter" panel of a list.
const nameOf = (x: LeadRow) => x.patient_name ?? x.contact_name ?? `Lead ${SOURCE[x.source] ?? x.source} · ${when(x.created_at)}`;
const isHidden = (x: LeadRow) => x.consent_masked && !x.patient_name && !x.contact_name;
const response = (x: LeadRow) => answered(x);
const stageBadge = (x: LeadRow) => { const [label, tone] = STAGE[x.stage] ?? STAGE.new; return <StatusBadge tone={tone}>{label}</StatusBadge>; };
const lateText = (x: LeadRow) => `Lewat ${x.sla_minutes} menit, belum dibalas`;
const lateBadge = (x: LeadRow) => x.sla_overdue && <StatusBadge tone="danger">{lateText(x)}</StatusBadge>;
// Hubungi Lagi (0366): the day written in Catat Kontak, and what came of the last contact.
const again = (x: LeadRow) => (x.contact_next_on ? `Hubungi lagi ${dayText(x.contact_next_on)}` : null);
const lastContact = (x: LeadRow) => (x.last_contact ? `Kontak terakhir: ${CONTACT_RESULT[x.last_contact.result] ?? x.last_contact.result}` : null);
const dueBadge = (x: LeadRow) => (x.contact_due === "late" ? <StatusBadge tone="danger">Terlambat dihubungi</StatusBadge> : x.contact_due === "today" ? <StatusBadge tone="warning">Hubungi hari ini</StatusBadge> : null);
const handled = (x: LeadRow) => x.assignee_name ?? "Belum ditugaskan";
// A tablet only: beside an open lead, from t4, the list is rows.
const COLUMNS: [DataColumn<LeadRow>, ...DataColumn<LeadRow>[]] = [
  { id: "lead", label: "Lead", cell: (x) => (
    <PersonCell name={nameOf(x)} href={`/lead/${x.id}`} detail={<>
      {isHidden(x) && <span className="block">Kontak tersembunyi</span>}
      {again(x) && <span className={`block ${x.contact_due === "late" ? "font-medium text-destructive" : ""}`}>{again(x)}</span>}
      <UntilTier at="t3">{SOURCE[x.source] ?? x.source}</UntilTier><UntilTier at="t4">{x.branch_name ?? "Belum diarahkan"}</UntilTier>
    </>} />
  ) },
  { id: "tahap", label: "Tahap", cell: (x) => <span className="grid min-w-0 justify-items-start gap-1">{stageBadge(x)}{/* words, not a badge: a badge in a cell keeps one line and would run over the next column at 200% text */}
    <UntilTier at="t3">{x.sla_overdue && <span className="font-medium text-destructive">{lateText(x)}</span>}</UntilTier></span> },
  { id: "sumber", label: "Sumber", at: "t3", cell: (x) => <>{SOURCE[x.source] ?? x.source}{x.campaign_name && <span className={`block ${muted}`}>{x.campaign_name}</span>}</> },
  { id: "cabang", label: "Cabang", at: "t4", cell: (x) => x.branch_name ?? "Belum diarahkan" },
  { id: "penanganan", label: "Ditangani", cell: handled },
  { id: "dibuat", label: "Dibuat", at: "t3", cell: (x) => <>{when(x.created_at)}{lateBadge(x) ? <span className="mt-1 block">{lateBadge(x)}</span> : response(x) && <span className={`block ${muted}`}>{response(x)}</span>}</> },
];

async function Leads({ sp }: { sp: SP }) {
  const { stage, scope } = leadFilter(sp);
  const d = await loadLeads(stage, scope);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "lead", page: "/lead", roles: [...LEAD_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Lead belum bisa dimuat.", retryHref: "/lead" }} />;
  const l = d.d;
  const q = (k: string, v: string) => { const o = new URLSearchParams({ tahap: stage, lingkup: scope, [k]: v }); return `/lead?${o.toString()}`; };
  // every stage chip carries its count (0 included): Terbuka = the open stages, Semua = all
  const n = (k: string) => Number(l.counts[k as keyof typeof l.counts] ?? 0);
  const total = (ks: readonly string[]) => ks.reduce((a, k) => a + n(k), 0);
  const chips: { label: string; count: number; href: string; active: boolean }[] = STAGE_FILTERS.map(([k, label]) => ({ label, count: k === "open" ? total(["new", "contacted", "booked", "arrived"]) : k === "all" ? total(Object.keys(STAGE)) : n(k),
    href: q("tahap", k), active: stage === k }));
  // The two views of Hubungi Lagi stand first after Terbuka: what has to be done today.
  chips.splice(1, 0, ...CALL_FILTERS.map(([k, label]) => ({ label, count: Number(k === "call_today" ? l.calls.today : l.calls.late), href: q("tahap", k), active: stage === k })));
  const filtered = stage !== "open" || scope !== "all";
  const campaigns = (d.campaigns?.campaigns ?? []).filter((c) => c.active).map((c) => ({ id: c.id, name: c.name }));
  const reads = l.role === "marketing" || l.role === "auditor" ? " Mode baca: identitas tampil hanya bila diizinkan (persetujuan promosi untuk Marketing)."
    : l.role === "owner" ? " Mode baca: Owner melihat lead tanpa mengubahnya." : "";
  return (
    <ListPage pane as="section" title={TITLE} subtitle={ABOUT + reads} actionSlot={l.can_write && <CreateLeadForm ctx={d.ctx} campaigns={campaigns} />} secondary={[...callsOf(l.calls, stage), ...linksOf(l.role)]}
      tabs={chips} tabsLabel="Tahap"
      toolbar={
        <form method="get" action="/lead" className={FILTER_FORM}>
          <input type="hidden" name="tahap" value={stage} />
          <FilterFields applied={scope === "all" ? [] : [{ label: scopeText(scope), clearHref: q("lingkup", "all") }]}>
            <Choice name="lingkup" label="Penanganan" value={scope} options={SCOPE_FILTERS} />
          </FilterFields>
        </form>
      }
      state={l.leads.length > 0 ? { kind: "rows" } : filtered ? { kind: "filtered-empty", message: stage === "call_today" ? "Tidak ada lead yang harus dihubungi hari ini." : stage === "call_late" ? "Tidak ada lead yang terlambat dihubungi." : "Tidak ada lead untuk filter ini.", clearHref: "/lead" }
        : { kind: "empty", art: <PesanSepiScene />, message: l.can_write ? "Belum ada lead. Tambahkan lead dari Pesan atau dengan Tambah Lead." : "Belum ada lead." }}>
      <TableOrRows label="Daftar lead" rows={l.leads} rowKey={(x) => x.id} columns={COLUMNS} row={(x) => (
        <WorkRow key={x.id} person name={nameOf(x)} href={`/lead/${x.id}`} badge={<>{stageBadge(x)}{lateBadge(x)}{dueBadge(x)}</>}
          detail={[SOURCE[x.source] ?? x.source, x.campaign_name, x.branch_name ?? "Belum diarahkan ke cabang", x.assignee_name ? `Ditangani ${x.assignee_name}` : "Belum ditugaskan",
            // an unnamed lead already carries its time in the title
            x.patient_name || x.contact_name ? `Dibuat ${when(x.created_at)}` : null, response(x), again(x), lastContact(x), isHidden(x) ? "Kontak tersembunyi" : null].filter(Boolean).join(" · ")} />
      )} />
      {l.leads.length >= 200 && <p role="status" className={muted}>Menampilkan 200 lead yang terakhir diubah. Pakai filter untuk mempersempit daftar.</p>}
    </ListPage>
  );
}

async function Campaigns() {
  const d = await loadCampaigns();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={CAMPAIGN_TITLE} state={{ kind: "permission", object: "kampanye", roles: [...CAMPAIGN_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={CAMPAIGN_TITLE} back={BACK} state={{ kind: "error", message: "Kampanye belum bisa dimuat.", retryHref: "/lead?segmen=kampanye" }} />;
  const l = d.d;
  type C = (typeof l.campaigns)[number];
  const state = (c: C) => <StatusBadge tone={c.active ? "success" : "neutral"}>{c.active ? "Aktif" : "Nonaktif"}</StatusBadge>;
  return (
    <ListPage as="section" title={CAMPAIGN_TITLE} back={BACK} actionSlot={l.can_manage && <CampaignForm ctx={d.ctx} />}
      subtitle={`Penanda dari promosi mana sebuah lead datang.${l.can_manage ? "" : " Mode baca: kampanye dikelola Owner, Admin Pusat dan Marketing."}`}
      secondary={KAMPANYE_ROLES.has(l.role) ? [{ label: "Jadwalkan ke Segmen", href: "/kampanye", icon: <CalendarClock aria-hidden="true" /> }] : undefined}
      state={l.campaigns.length > 0 ? { kind: "rows" } : { kind: "empty", art: <PesanSepiScene />, message: `Belum ada kampanye.${l.can_manage ? " Mulai dengan Tambah Kampanye." : ""}` }}>
      <TableOrRows<C> label="Kampanye" rows={l.campaigns} rowKey={(c) => c.id}
        columns={[
          { id: "nama", label: "Kampanye", fill: true, cell: (c) => <ItemCell name={c.name} code={c.code} /> },
          { id: "kanal", label: "Kanal", cell: (c) => CHANNEL[c.channel] ?? c.channel },
          { id: "lead", label: "Lead", numeric: true, cell: (c) => `${c.leads} lead` },
          { id: "status", label: "Status", cell: state },
        ]}
        row={(c) => <WorkRow key={c.id} name={c.name} badge={state(c)} detail={[c.code, CHANNEL[c.channel] ?? c.channel, `${c.leads} lead`].join(" · ")} />} />
    </ListPage>
  );
}

// Tindak Lanjut (PR-30; T-093, DEC-105): followup_list by view (all open, due today, overdue) and scope; the reader decides the rows per role
// (BC its own BC queue, manager its branch, finance receivables, marketing dormant). Rows name the reason and the due date; "Buka Pasien" opens
// the profile for the roles that read one. Writers (central CS, manager, BC) close, postpone, skip, take or release each task.
async function FollowUps({ sp }: { sp: SP }) {
  const view = FU_VIEWS.find(([k]) => k === sp.tampilan) ?? FU_VIEWS[0];
  const scope = (typeof sp.lingkup === "string" && SCOPES.has(sp.lingkup) ? sp.lingkup : "all") as FollowupScope;
  const rule = typeof sp.alasan === "string" && Object.hasOwn(RULE, sp.alasan) ? (sp.alasan as FollowupRule) : undefined;
  const d = await loadFollowups(view[2], scope, rule);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={FU_TITLE} state={{ kind: "permission", object: "tindak lanjut", page: "/lead/tindak-lanjut", role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={FU_TITLE} state={{ kind: "error", message: "Tindak lanjut belum bisa dimuat.", retryHref: "/lead?segmen=tindak-lanjut" }} />;
  const l = d.d;
  const q = (k: string, v: string) => `/lead?${new URLSearchParams({ segmen: "tindak-lanjut", tampilan: view[0], lingkup: scope, ...(rule ? { alasan: rule } : {}), [k]: v })}`;
  const rows = l.followups;
  const only = FOLLOWUP_RULES[l.role];
  const reasons = Object.entries(RULE).filter(([k]) => !only || only.includes(k as FollowupRule));
  const filtered = view[0] !== "terbuka" || scope !== "all" || rule !== undefined;
  const done = typeof sp.ok === "string" && Object.hasOwn(FU_DONE, sp.ok) ? FU_DONE[sp.ok] : undefined;
  const opens = (PROFILE_READERS as readonly string[]).includes(l.role);
  // lazy: the Tunda bounds use the Jakarta date of the reader's clock; a WITA/WIT branch near midnight may be a day off, and the database
  // re-checks the bound in the branch's own date (followup_update) and the refusal says why. Upgrade: the branch date in followup_json.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(l.now));
  const reason = (f: FollowupRow) => RULE[f.rule_code as keyof typeof RULE] ?? "Tindak lanjut";
  const who = (f: FollowupRow) => f.patient_name ?? (f.patient_mrn ? `Pasien ${f.patient_mrn}` : "Kontak tersembunyi");
  const applied: AppliedFilter[] = [
    ...(scope === "all" ? [] : [{ label: scopeText(scope), clearHref: q("lingkup", "all") }]),
    ...(rule ? [{ label: RULE[rule as keyof typeof RULE] ?? rule, clearHref: q("alasan", "") }] : []),
  ];
  const product = (f: FollowupRow) => (f.refill?.product && f.refill.handed_on && f.refill.ends_on
    ? `${f.refill.product}, diserahkan ${dayText(f.refill.handed_on)}, diperkirakan habis ${dayText(f.refill.ends_on)}` : null);
  const facts = (f: FollowupRow) => ({
    name: who(f),
    href: opens && f.patient_id && !f.consent_masked ? `/pasien/${f.patient_id}` : undefined,
    badge: <>
      {f.overdue ? <StatusBadge tone="danger">Terlambat</StatusBadge> : f.due_today ? <StatusBadge tone="warning">Hari ini</StatusBadge> : null}
      {f.promo_blocked && <StatusBadge tone="neutral">Tidak ada persetujuan promosi</StatusBadge>}
    </>,
    detail: <>
      {f.patient_name && f.patient_mrn && <span className="block">{f.patient_mrn}</span>}
      {product(f) && <span className="block">{product(f)}</span>}
      <UntilTier at="t4">{[reason(f), `Jatuh tempo ${dayText(f.due_on)}`, f.snooze_count > 0 ? `ditunda ${f.snooze_count}×` : null, f.branch_name, f.assignee_name ? `Ditangani ${f.assignee_name}` : "Belum ditugaskan"].filter(Boolean).join(" · ")}</UntilTier>
    </>,
    cells: [reason(f), <span key="tempo">{`Jatuh tempo ${dayText(f.due_on)}`}{f.snooze_count > 0 && <span className={`block ${muted}`}>{`Ditunda ${f.snooze_count}×`}</span>}</span>,
      f.branch_name, f.assignee_name ? `Ditangani ${f.assignee_name}` : "Belum ditugaskan"],
  });
  return (
    <ListPage as="section" title={FU_TITLE} back={inMenu(l.role, "tindak-lanjut") || !LEAD_READERS.has(l.role) ? undefined : BACK}
      subtitle={l.can_write ? "Pasien yang perlu dihubungi lagi, yang paling dulu jatuh tempo di atas." : `Mode baca: tindak lanjut dikerjakan CS Pusat, manajer dan BC.${FU_ONLY[l.role] ?? ""}`}
      secondary={["owner", "manager", "central_cs", "bc"].includes(l.role) ? [{ label: "Paket Belum Dijadwalkan", href: "/kasir/paket-saldo/belum-dijadwalkan", icon: <CalendarPlus aria-hidden="true" /> }] : undefined}
      toolbar={
        <form method="get" action="/lead" className={FILTER_FORM}>
          {done && <div className="basis-full"><SuccessNotice message={done} /></div>}
          <SecondTrack label="Tampilan tindak lanjut" short="Tampilan" items={FU_VIEWS.map(([k, label]) => ({ label, href: q("tampilan", k), active: view[0] === k }))} />
          <input type="hidden" name="segmen" value="tindak-lanjut" />
          <input type="hidden" name="tampilan" value={view[0]} />
          {(l.can_write || reasons.length > 1) && (
            <FilterFields applied={applied}>
              {l.can_write && <Choice name="lingkup" label="Penanganan" value={scope} options={SCOPE_FILTERS} />}
              {reasons.length > 1 && <Choice name="alasan" label="Alasan" value={rule ?? ""} options={[["", "Semua alasan"], ...(reasons as [string, string][])]} />}
            </FilterFields>
          )}
        </form>
      }
      state={rows.length > 0 ? { kind: "rows" }
        : filtered ? { kind: "filtered-empty", message: "Tidak ada tindak lanjut untuk filter ini.", clearHref: "/lead?segmen=tindak-lanjut" }
        : { kind: "empty", art: <BeresScene />, message: FU_NONE[l.role] ?? "Belum ada tindak lanjut terbuka. Tugas dibuat otomatis dari kontrol, paket, piutang, tidak datang dan survei." }}>
      <RowList label="Daftar tindak lanjut">
        {rows.map((f) => l.can_write && d.staffId ? (
          <FollowupItem key={`${f.id}|${f.due_on}|${f.assignee_staff_id ?? ""}`} ctx={d.ctx} id={f.id} me={d.staffId} {...facts(f)}
            complaint={f.rule_code === "survey_low" && f.source_id && ["central_cs", "manager"].includes(l.role) ? { survey: f.source_id, reported: d.reported.get(f.source_id) } : undefined}
            contact={f.patient_id ? d.contact[f.patient_id] : undefined} assignee={f.assignee_staff_id} snoozeMin={addDays(f.due_on > today ? f.due_on : today, 1)} snoozeMax={addDays(today, 90)} view={view[0]} scope={scope} reason={rule}
            canPhone={f.state === "open" && (f.assignee_staff_id ? f.assignee_staff_id === d.staffId : f.role_queue === (l.role === "bc" ? "bc" : "cs"))} />
        ) : <WorkRow key={f.id} person {...facts(f)} />)}
      </RowList>
      {Object.values(d.contact).some((c) => c.masked && !c.conversation) && <p className={muted}>Nomor pasien disamarkan. Tekan Tampilkan Nomor pada tugas yang Anda pegang untuk menghubunginya. Setiap kali nomor dibuka, tercatat di Log Audit.</p>}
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

export default function DaftarLead({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title={TITLE} subtitle={ABOUT} state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
