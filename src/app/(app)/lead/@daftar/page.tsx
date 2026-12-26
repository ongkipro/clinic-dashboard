// The list side of /lead (UX-18, 17:171, 19:164, PR-29; T-092), one address for three lists: Lead, Tindak Lanjut (T-093) and Kampanye (?segmen=).
// Lead stands beside the open lead from t4 (../layout.tsx); the other two have no record of their own and fill the page.
// the leads by stage (Terbuka, Baru … Hilang) and scope (Semua, Milikku, Belum Ditugaskan) with source, campaign, branch, assignee and the first-response SLA. Central CS,
// BC (own), manager work it; owner reads; marketing and the auditor read masked (DEC-104). Tindak Lanjut (PR-30, DEC-105): the follow-up
// queue by due date (Semua terbuka, Jatuh tempo hari ini, Terlambat) and scope; central CS, manager and BC close, postpone, skip or take tasks.
// No second bar under the shared tabs: a role whose menu has no Tindak Lanjut or Kampanye gets a link to it in the header of Lead (for
// marketing one link, so it stays in sight on a phone), and those lists then link back.
import { followupText } from "../../../../lib/ready-messages";
import { CalendarClock, CalendarPlus, ListChecks, Megaphone, PhoneCall } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { menuFor } from "../../../../components/shell/nav";
import { BeresScene, PesanSepiScene } from "../../../../components/art/scenes";
import { Pager, UntilTier } from "../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { SearchOverList } from "../../../../components/templates/search-over-list";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { lastText, wishParts } from "../../../../modules/patients/contact/words";
import type { FollowupRow, FollowupRule, FollowupScope } from "../../../../modules/crm/followups/followups";
import { LEAD_PAGE } from "../../../../modules/crm/leads/leads";
import { PROFILE_READERS } from "../../../../modules/patients/profile";
import { PAGE_ROLES as KAMPANYE_ROLES } from "../../kampanye/data";
import { ThankFriend } from "../../pasien/[id]/thank-friend";
import { PLAN_STEP as STEPS, planStep, REASON as RULE } from "../../pasienku/model";
import { when } from "../../templat/labels";
import { todayAt } from "../../branch-time";
import { CAMPAIGN_READERS, branchOf, FOLLOWUP_RULES, LEAD_READERS, leadFilter, loadCampaigns, loadFollowups, loadLeads } from "../data";
import { Choice } from "../choice";
import { LeadRows } from "../rows";
import { SEARCHERS } from "../roles";
import { searchLeadsAction } from "../search-action";
import { CampaignForm, CreateLeadForm, FollowupItem } from "../forms";
import { addDays, CALL_FILTERS, CHANNEL, dayText, FU_DONE, FU_VIEWS, LATE, outcomeOf, SCOPE_FILTERS, STAGE, STAGE_FILTERS } from "../labels";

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

// One branch of a clinic with more: the homes of the manager and Central CS open the list with it (?cabang=).
const BranchChoice = ({ branches, value }: { branches: { id: string; name: string }[]; value?: string }) =>
  branches.length > 1 ? <Choice name="cabang" label="Cabang" value={value ?? ""} options={[["", "Semua cabang"], ...branches.map((b) => [b.id, b.name] as const)]} /> : null;
const branchApplied = (branches: { id: string; name: string }[], value: string | undefined, clearHref: string): AppliedFilter[] =>
  value ? [{ label: branches.find((b) => b.id === value)?.name ?? "Cabang lain", clearHref }] : [];

async function Leads({ sp }: { sp: SP }) {
  const { stage, scope, page, branch } = leadFilter(sp);
  const d = await loadLeads(stage, scope, page, branch);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "lead", page: "/lead", roles: [...LEAD_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Lead belum bisa dimuat.", retryHref: "/lead" }} />;
  const l = d.d;
  const q = (k: string, v: string) => { const o = new URLSearchParams({ tahap: stage, lingkup: scope, cabang: branch ?? "", [k]: v }); for (const x of ["hal", "cabang"]) if (!o.get(x)) o.delete(x); return `/lead?${o.toString()}`; };
  const from = (page - 1) * LEAD_PAGE;
  if (page > 1 && l.leads.length === 0) redirect(q("hal", "")); // the page went away while it was open
  // every stage chip carries its count (0 included): Terbuka = the open stages, Semua = all
  const n = (k: string) => Number(l.counts[k as keyof typeof l.counts] ?? 0);
  const total = (ks: readonly string[]) => ks.reduce((a, k) => a + n(k), 0);
  const chips: { label: string; count: number; href: string; active: boolean }[] = STAGE_FILTERS.map(([k, label]) => ({ label, count: k === "open" ? total(["new", "contacted", "booked", "arrived"]) : k === "all" ? total(Object.keys(STAGE)) : n(k),
    href: q("tahap", k), active: stage === k }));
  // The two views of Hubungi Lagi stand first after Terbuka: what has to be done today.
  chips.splice(1, 0, ...CALL_FILTERS.map(([k, label]) => ({ label, count: Number(k === "call_today" ? l.calls.today : l.calls.late), href: q("tahap", k), active: stage === k })));
  if (Number(l.late) > 0 || stage === LATE[0]) chips.splice(1, 0, { label: LATE[1], count: Number(l.late), href: q("tahap", LATE[0]), active: stage === LATE[0] });
  const filtered = stage !== "open" || scope !== "all" || branch !== undefined;
  const campaigns = (d.campaigns?.campaigns ?? []).filter((c) => c.active).map((c) => ({ id: c.id, name: c.name }));
  const reads = l.role === "marketing" || l.role === "auditor" ? " Mode baca: identitas tampil hanya bila diizinkan (persetujuan promosi untuk Marketing)."
    : l.role === "owner" ? " Mode baca: Owner melihat lead tanpa mengubahnya." : "";
  const card = { label: "Daftar lead", count: l.leads.length };
  const list = [
    <LeadRows key="baris" label="Daftar lead" list={card} rows={l.leads} zoneOf={d.zoneOf} />,
    // "Lead 1 sampai 50 dari 62": only when there is another page
    l.total > LEAD_PAGE && <Pager key="hal" text={`Lead ${from + 1} sampai ${from + l.leads.length} dari ${l.total}.`} pages={{ current: page, count: Math.ceil(l.total / LEAD_PAGE), href: (n) => q("hal", n === 1 ? "" : String(n)) }} />,
  ];
  const filter = (
    <form method="get" action="/lead" className={FILTER_FORM}>
      <input type="hidden" name="tahap" value={stage} />
      <FilterFields applied={[...(scope === "all" ? [] : [{ label: scopeText(scope), clearHref: q("lingkup", "all") }]), ...branchApplied(d.branches, branch, q("cabang", ""))]}>
        <Choice name="lingkup" label="Penanganan" value={scope} options={SCOPE_FILTERS} />
        <BranchChoice branches={d.branches} value={branch} />
      </FilterFields>
    </form>
  );
  const searches = SEARCHERS.has(l.role) && l.leads.length > 0; // the filter then stands beside the search
  return (
    <ListPage noun="lead" pane as="section" title={TITLE} subtitle={ABOUT + reads} actionSlot={l.can_write && <CreateLeadForm ctx={d.ctx} campaigns={campaigns} services={d.services} />} secondary={[...callsOf(l.calls, stage), ...linksOf(l.role)]}
      tabs={chips} tabsLabel="Tahap"
      toolbar={searches ? undefined : filter}
      state={l.leads.length > 0 ? { kind: "rows" } : filtered ? { kind: "filtered-empty", message: stage === "call_today" ? "Tidak ada lead yang harus dihubungi lagi hari ini." : stage === "call_late" ? "Tidak ada lead yang terlambat dihubungi lagi." : stage === LATE[0] ? "Tidak ada lead yang lewat batas balas." : "Tidak ada lead untuk filter ini.", clearHref: "/lead" }
        : { kind: "empty", art: <PesanSepiScene />, message: l.can_write ? "Belum ada lead. Tambahkan lead dari Pesan atau dengan Tambah Lead." : "Belum ada lead." }}>
      {searches ? <SearchOverList list={{ ...card, count: l.total > LEAD_PAGE ? undefined : card.count }} tools={filter} ctx={d.ctx} action={searchLeadsAction} noun="lead" also="di semua tahap">{list}</SearchOverList> : list}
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
    <ListPage noun="kampanye" as="section" title={CAMPAIGN_TITLE} back={BACK} actionSlot={l.can_manage && <CampaignForm ctx={d.ctx} />}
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
  const branch = branchOf(sp);
  const d = await loadFollowups(view[2], scope, rule, branch);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={FU_TITLE} state={{ kind: "permission", object: "tindak lanjut", page: "/lead/tindak-lanjut", role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={FU_TITLE} state={{ kind: "error", message: "Tindak lanjut belum bisa dimuat.", retryHref: "/lead?segmen=tindak-lanjut" }} />;
  const l = d.d;
  const q = (k: string, v: string) => `/lead?${new URLSearchParams({ segmen: "tindak-lanjut", tampilan: view[0], lingkup: scope, ...(rule ? { alasan: rule } : {}), ...(branch ? { cabang: branch } : {}), [k]: v })}`;
  const past = view[2] === "closed";
  const rows = l.followups;
  const only = FOLLOWUP_RULES[l.role];
  const reasons = Object.entries(RULE).filter(([k]) => !only || only.includes(k as FollowupRule));
  const filtered = view[0] !== "terbuka" || scope !== "all" || rule !== undefined || branch !== undefined;
  const done = typeof sp.ok === "string" && Object.hasOwn(FU_DONE, sp.ok) ? FU_DONE[sp.ok] : undefined;
  // opened from another page for one task (Pasienku): that row is marked, or a sentence says why it is not here
  const asked = typeof sp.tugas === "string" ? sp.tugas : null;
  const gone = asked !== null && !rows.some((f) => f.id === asked);
  const opens = (PROFILE_READERS as readonly string[]).includes(l.role);
  // the Tunda bounds in the day of the task's branch, as followup_update checks them
  const todayOf = (f: FollowupRow) => todayAt(d.zoneOf(f.branch_id), new Date(l.now));
  const reason = (f: FollowupRow) => planStep(f) ? STEPS[planStep(f)!] : RULE[f.rule_code as keyof typeof RULE] ?? "Tindak lanjut";
  const who = (f: FollowupRow) => f.patient_name ?? (f.patient_mrn ? `Pasien ${f.patient_mrn}` : "Kontak tersembunyi");
  const applied: AppliedFilter[] = [
    ...(scope === "all" ? [] : [{ label: scopeText(scope), clearHref: q("lingkup", "all") }]),
    ...(rule ? [{ label: RULE[rule as keyof typeof RULE] ?? rule, clearHref: q("alasan", "") }] : []),
    ...branchApplied(d.branches, branch, q("cabang", "")),
  ];
  const product = (f: FollowupRow) => (f.refill?.product && f.refill.handed_on && f.refill.ends_on
    ? `${f.refill.product}, diserahkan ${dayText(f.refill.handed_on)}, diperkirakan habis ${dayText(f.refill.ends_on)}` : null);
  // the thank-you for a friend brought (0528): who gives it, and what the others read
  const gives = ["owner", "manager"].includes(l.role);
  const value = (f: FollowupRow) => `Rp${new Intl.NumberFormat("id-ID").format(f.thanks?.amount ?? 0)}`;
  const thanks = (f: FollowupRow) => (f.thanks ? `Mengajak ${f.thanks.friend} (${f.thanks.friend_mrn}), yang sudah datang dan membayar. ${gives ? `Voucher berlaku ${f.thanks.days} hari.` : "Voucher diberikan manajer cabang atau Owner."}` : null);
  // her wishes, and who spoke to her last: nobody calls a patient a colleague just had on the phone (FF-6)
  const about = (f: FollowupRow) => { const id = f.patient_id ?? "", w = d.about.wish[id]; return [w?.special && "Tamu khusus", ...wishParts(w), lastText(d.about.last[id], (iso) => when(iso, d.zoneOf(f.branch_id)))].filter(Boolean).join(" · "); };
  const due = (f: FollowupRow) => (f.closed_at ? `Ditutup ${when(f.closed_at, d.zoneOf(f.branch_id))}` : `Jatuh tempo ${dayText(f.due_on).replaceAll(" ", "\u00a0")}`);
  const facts = (f: FollowupRow) => ({
    name: who(f),
    href: opens && f.patient_id && !f.consent_masked ? `/pasien/${f.patient_id}` : undefined,
    badge: <>
      {past && <StatusBadge tone={f.state === "done" ? "success" : "neutral"}>{outcomeOf(f)}</StatusBadge>}
      {f.overdue ? <StatusBadge tone="danger">Terlambat</StatusBadge> : f.due_today ? <StatusBadge tone="warning">Hari ini</StatusBadge> : null}
      {f.promo_blocked && <StatusBadge tone="neutral">Tidak ada persetujuan promosi</StatusBadge>}
    </>,
    detail: <>
      {f.patient_name && f.patient_mrn && <span className="block">{f.patient_mrn}</span>}
      {product(f) && <span className="block">{product(f)}</span>}
      {thanks(f) && <span className="block">{thanks(f)}</span>}
      {about(f) && <span className="block">{about(f)}</span>}
      {f.outcome_note && <span className="block">{`Catatan: ${f.outcome_note}`}</span>}
      <UntilTier at="t4">{[reason(f), due(f), f.snooze_count > 0 ? `ditunda ${f.snooze_count}×` : null, f.branch_name, f.assignee_name ? `Ditangani ${f.assignee_name}` : "Belum ditugaskan"].filter(Boolean).join(" · ")}</UntilTier>
    </>,
    cells: [reason(f), <span key="tempo">{due(f)}{f.snooze_count > 0 && <span className={`block ${muted}`}>{`Ditunda ${f.snooze_count}×`}</span>}</span>,
      f.branch_name, f.assignee_name ? `Ditangani ${f.assignee_name}` : "Belum ditugaskan"],
  });
  return (
    <ListPage as="section" title={FU_TITLE} back={inMenu(l.role, "tindak-lanjut") || !LEAD_READERS.has(l.role) ? undefined : BACK}
      subtitle={past ? "Tindak lanjut yang sudah ditutup, yang terbaru di atas. Yang sudah ditutup tidak dibuka lagi." : l.can_write ? "Pasien yang perlu dihubungi lagi, yang paling dulu jatuh tempo di atas." : `Mode baca: tindak lanjut dikerjakan CS Pusat, manajer dan BC.${FU_ONLY[l.role] ?? ""}`}
      secondary={["owner", "manager", "central_cs", "bc"].includes(l.role) ? [{ label: "Paket Belum Dijadwalkan", href: "/kasir/paket-saldo/belum-dijadwalkan", icon: <CalendarPlus aria-hidden="true" /> }] : undefined}
      toolbar={
        <form method="get" action="/lead" className={FILTER_FORM}>
          {done && <div className="basis-full"><SuccessNotice message={done} /></div>}
          {gone && <p role="status" className={`m-0 basis-full ${muted}`}>Tugas yang dibuka tidak ada di daftar ini lagi. Mungkin sudah selesai, ditunda atau diambil orang lain.</p>}
          <SecondTrack label="Tampilan tindak lanjut" short="Tampilan" items={FU_VIEWS.map(([k, label]) => ({ label, href: q("tampilan", k), active: view[0] === k }))} />
          <input type="hidden" name="segmen" value="tindak-lanjut" />
          <input type="hidden" name="tampilan" value={view[0]} />
          {(l.can_write || reasons.length > 1 || d.branches.length > 1) && (
            <FilterFields applied={applied}>
              {l.can_write && <Choice name="lingkup" label="Penanganan" value={scope} options={SCOPE_FILTERS} />}
              {reasons.length > 1 && <Choice name="alasan" label="Alasan" value={rule ?? ""} options={[["", "Semua alasan"], ...(reasons as [string, string][])]} />}
              <BranchChoice branches={d.branches} value={branch} />
            </FilterFields>
          )}
        </form>
      }
      state={rows.length > 0 ? { kind: "rows" }
        : filtered ? { kind: "filtered-empty", message: past ? "Belum ada tindak lanjut yang ditutup untuk filter ini." : "Tidak ada tindak lanjut untuk filter ini.", clearHref: "/lead?segmen=tindak-lanjut" }
        : { kind: "empty", art: <BeresScene />, message: FU_NONE[l.role] ?? "Belum ada tindak lanjut terbuka. Tugas dibuat otomatis dari kontrol, paket, piutang, tidak datang dan survei." }}>
      <RowList label="Daftar tindak lanjut">
        {rows.map((f) => l.can_write && d.staffId && !past ? (
          <FollowupItem key={`${f.id}|${f.due_on}|${f.assignee_staff_id ?? ""}`} ctx={d.ctx} id={f.id} here={f.id === asked} me={d.staffId} {...facts(f)}
            complaint={f.rule_code === "survey_low" && f.source_id && ["central_cs", "manager"].includes(l.role) ? { survey: f.source_id, reported: d.reported.get(f.source_id) } : undefined}
            contact={f.patient_id ? d.contact[f.patient_id] : undefined} assignee={f.assignee_staff_id} snoozeMin={addDays(f.due_on > todayOf(f) ? f.due_on : todayOf(f), 1)} snoozeMax={addDays(todayOf(f), 90)} view={view[0]} scope={scope} branch={branch} reason={rule}
            others={d.open.filter((o) => o.id !== f.id && f.patient_id && o.patient_id === f.patient_id && o.rule_code !== "referral_thanks").map((o) => ({ id: o.id, label: [reason(o), due(o), o.branch_id === f.branch_id ? null : o.branch_name].filter(Boolean).join(" · ") }))}
            // no text where the list hides the person or promotion is refused
            thanks={f.rule_code === "referral_thanks" ? { referral: gives && f.thanks && f.source_id ? f.source_id : undefined, value: value(f) } : undefined}
            text={!f.consent_masked && !f.promo_blocked && f.rule_code !== "referral_thanks" ? followupText(d.facts, planStep(f) === "plan_stage" ? "plan_stage" : f.rule_code, { name: f.patient_name, branch: f.branch_name, booking: d.facts.bookingLink }) : undefined}
            canPhone={f.state === "open" && (f.assignee_staff_id ? f.assignee_staff_id === d.staffId : f.role_queue === (l.role === "bc" ? "bc" : "cs"))} />
        ) : <WorkRow key={f.id} person {...facts(f)}>{!past && gives && f.thanks && f.source_id && <ThankFriend ctx={d.ctx} referral={f.source_id} inviter={who(f)} value={value(f)} />}</WorkRow>)}
      </RowList>
      {Object.values(d.contact).some((c) => c.masked && !c.conversation) && <p className={muted}>Nomor pasien disamarkan. Tekan Tampilkan Nomor pada tugas yang Anda pegang untuk menghubunginya. Setiap kali nomor dibuka, tercatat di Log Audit.</p>}
      {rows.length >= 200 && <p role="status" className={muted}>Menampilkan 200 tugas pertama. Pakai filter untuk mempersempit daftar.</p>}
    </ListPage>
  );
}

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  if (sp.segmen === "kampanye") return <Campaigns />;
  // New leads and tasks appear by themselves; text typed in a row or a form stays (worklist-refresh.tsx).
  return <><WorklistRefresh />{sp.segmen === "tindak-lanjut" ? <FollowUps sp={sp} /> : <Leads sp={sp} />}</>;
}

export default function DaftarLead({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title={TITLE} subtitle={ABOUT} state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
