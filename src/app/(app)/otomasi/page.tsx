// Otomasi, Pengingat & Aftercare (UX-55, 17:94 / 17:183, 19:166, PR-94; T-097): four tabs (?bagian=) — Skenario Otomasi (SET-19: Admin Pusat and
// the owner change it, marketing proposes a draft for them), Aturan Pengingat Cabang (SET-18 per branch), Teks Aftercare Layanan (each
// service's aftercare state, edited in the catalog) and Log Pesan (the automation occurrences, by role and consent). States: loading,
// empty, filtered-empty, error, success (the forms), blocked (a pending draft blocks a second; "Batas pesan per pasien tercapai").
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PesanSepiScene } from "../../../components/art/scenes";
import { SectionCard } from "../../../components/dashboard/section-card";
import { type DataColumn, UntilTier } from "../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../components/templates/list-toolbar";
import { ItemCell, PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage } from "../../../components/templates/templates";
import { Disclosure } from "../../../components/ui/disclosure";
import { NotActive } from "../../../components/ui/not-active";
import { Notice } from "../../../components/ui/notice";
import { LoadingList, SuccessNotice } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { whatsappSending } from "../../../lib/sending";
import type { LogRow } from "../../../modules/crm/automation/automation";
import { READERS as LAYANAN_READERS } from "../layanan/data";
import { Choice } from "../lead/choice";
import { TEMPLATE_DRAFTS } from "../../../modules/messaging/template-drafts";
import type { RenderedContext } from "../../../modules/org/context/context";
import { TemplateForm } from "../pesan/forms";
import { TEMPLATE_STATUS } from "../pesan/labels";
import { loadOtomasi, type Otomasi, type Service } from "./data";
import { DraftDecision, ReminderForm, ScenarioForm } from "./forms";
import { AFTERCARE_PENDING, CAPPED, day, DELIVERY, FIELDS, inWords, LOCKED, ONE_FIELD, PARTS, SCENARIO_LABEL, SCENARIOS, SKIP, STATE_FILTERS, TEMPLATES, UNKNOWN_HELP, WAITS_LOCKED } from "./labels";

export const metadata: Metadata = { title: "Otomasi, Pengingat & Aftercare" };
const TITLE = "Otomasi, Pengingat & Aftercare";
const ABOUT: Record<string, string> = {
  skenario: "Pesan yang dikirim sendiri oleh sistem ke pasien, dan kapan dikirim.",
  pengingat: "Jam pengingat janji untuk setiap cabang.",
  aftercare: "Petunjuk perawatan di rumah yang dikirim setelah kunjungan.",
  log: "Pesan otomatis yang sudah dan akan dikirim.",
};
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const SC = new Set(["pengingat", "aftercare", "kepuasan", "rencana", "belum_jadwal", "isi_ulang", "ulang_tahun", "ulasan"]);
const ST = new Set(STATE_FILTERS.map(([k]) => k));
type SP = Record<string, string | string[] | undefined>;
// the draft decision's outcome after its redirect (actions.ts go): a fixed map; any other value shows nothing. Presentation only.
const DONE: Record<string, string> = { disetujui: "Usulan disetujui.", ditolak: "Usulan ditolak.", ditarik: "Usulan ditarik." };

const receiver = (x: LogRow) => (x.consent_masked ? "Kontak tersembunyi" : x.patient_name ?? x.patient_mrn ?? "Tanpa nama");
const planned = (x: LogRow) => `${day(x.original_planned_for)}${x.planned_for && x.planned_for !== x.original_planned_for ? ` → ${day(x.planned_for)}` : ""}`;
const delivery = (x: LogRow) => <StatusBadge tone={DELIVERY[x.state]?.tone ?? "neutral"}>{DELIVERY[x.state]?.label ?? x.state}</StatusBadge>;
// why it waits or was left out: the daily cap moves it to another day, any other reason skips it
const why = (x: LogRow) => (
  <>
    {x.capped && <p className="m-0 text-xs font-medium text-warning">{CAPPED}</p>}
    {x.skip_reason && x.skip_reason !== "cap_horizon_exceeded" && <p className={muted}>{SKIP[x.skip_reason]}</p>}
  </>
);
const LOG_COLUMNS: [DataColumn<LogRow>, ...DataColumn<LogRow>[]] = [
  { id: "pasien", label: "Pasien", cell: (x) => <PersonCell name={receiver(x)} detail={<UntilTier at="t3">{x.branch_name}</UntilTier>} /> },
  { id: "skenario", label: "Skenario", cell: (x) => SCENARIO_LABEL[x.scenario] },
  { id: "cabang", label: "Cabang", at: "t3", cell: (x) => x.branch_name },
  { id: "rencana", label: "Rencana kirim", cell: planned },
  { id: "status", label: "Status", fill: true, cell: (x) => <div className="grid min-w-0 justify-items-start gap-1">{delivery(x)}{why(x)}</div> },
];

// The message each scenario sends, as the patient reads it: under the form, four across on a wide page. What Meta wants to know of it is folded. ready: null for a role that may not read the templates.
function Templates({ ready, made, ctx }: { ready: string[] | null; made: Otomasi["made"]; /** null: may not make a draft here */ ctx: RenderedContext | null }) {
  const state = (name: string) => made.find((t) => t.name === name)?.status;
  const draft = (name: string) => TEMPLATE_DRAFTS.find((t) => t.name === name);
  const body = (name: string) => made.find((t) => t.name === name)?.body ?? draft(name)?.body;
  const missing = ready ? TEMPLATES.filter(([k]) => !ready.includes(k)).length : 0;
  return (
    <SectionCard id="templat-dipakai" title={missing > 0 ? `Pesan tiap skenario (${missing} belum siap)` : "Pesan tiap skenario"} link={ready ? { label: "Buka Templat WhatsApp", href: "/pesan/templat" } : undefined}
      description="Skenario mengirim pesan setelah templatnya disetujui Meta. Bagian dalam kurung terisi sendiri.">
      <ul aria-label="Pesan tiap skenario" className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-3 p-0 @min-[40em]:grid-cols-2 @min-[80em]:grid-cols-4">
        {TEMPLATES.map(([k, kind, name]) => (
          <li key={k} className="grid min-w-0 content-start gap-1 rounded-lg border border-border p-3">
            <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{SCENARIO_LABEL[k]}</span>
            <span className={muted}>{kind}</span>
            <span className="text-sm [overflow-wrap:anywhere]">{body(name) ? inWords(k, body(name)!) : k === "ulasan" ? "Teksnya ditulis klinik, dengan tautan ulasan klinik sendiri." : "Teksnya belum ada."}</span>
            {ready && <StatusBadge tone={ready.includes(k) ? "success" : "neutral"} className="mt-1 justify-self-start">{ready.includes(k) ? "Siap" : state(name) ? `${TEMPLATE_STATUS[state(name)!]?.[0] ?? "Belum disetujui"}, belum dipakai` : "Belum ada"}</StatusBadge>}
            {ctx && !state(name) && draft(name) && <TemplateForm ctx={ctx} start={draft(name)} />}
          </li>
        ))}
      </ul>
      <Disclosure summary="Untuk templat di Meta">
        <p className={muted}>{`Nama templat dan urutan isiannya harus sama persis dengan daftar ini. ${ONE_FIELD}`}</p>
        <dl className="m-0 mt-2 grid min-w-0 gap-x-6 gap-y-2 text-xs @min-[40em]:grid-cols-2">
          {TEMPLATES.map(([k, , name]) => <div key={k} className="min-w-0 [overflow-wrap:anywhere]"><dt className="font-medium text-foreground">{`${SCENARIO_LABEL[k]}: ${name}`}</dt><dd className="m-0 text-muted-foreground">{FIELDS[k]}</dd></div>)}
        </dl>
      </Disclosure>
    </SectionCard>
  );
}

async function Content({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const scenario = typeof sp.skenario === "string" && SC.has(sp.skenario) ? sp.skenario : null;
  const state = typeof sp.status === "string" && ST.has(sp.status) ? sp.status : "all";
  const r = await loadOtomasi(scenario, state as never);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "otomasi", page: "/otomasi", role: r.role }} />;
  const d = r.d;
  const done = typeof sp.ok === "string" && Object.hasOwn(DONE, sp.ok) ? DONE[sp.ok] : undefined;
  const q = (k: string, v: string | null) => {
    const o = new URLSearchParams({ bagian: "log" });
    const s2 = k === "skenario" ? v : scenario;
    const st = k === "status" ? v : state;
    if (s2) o.set("skenario", s2);
    if (st && st !== "all") o.set("status", st);
    return `/otomasi?${o.toString()}`;
  };
  const parts = PARTS.filter(([k]) => k !== "log" || d.log);
  const part = parts.find(([k]) => k === sp.bagian)?.[0] ?? "skenario";
  const head = { as: "section", title: TITLE, subtitle: ABOUT[part], tabsLabel: "Bagian Otomasi",
    tabs: parts.map(([k, label]) => ({ label, href: k === "skenario" ? "/otomasi" : `/otomasi?bagian=${k}`, active: part === k })) } as const;
  // One line for both: nothing leaves yet, and on Skenario that promo is still locked besides.
  const promoLocked = part === "skenario" && !d.promoOpen;
  const inactive = !whatsappSending()
    ? <NotActive>{promoLocked ? WAITS_LOCKED : "Kirim pesan WhatsApp belum aktif. Aturan tersimpan dan pesan masuk antrean, tetapi belum dikirim ke pasien."}</NotActive>
    : promoLocked && <NotActive>{LOCKED}</NotActive>;

  if (part === "aftercare") {
    // HYG-AUDIT-48: the Master Layanan link only for its readers; marketing and central CS get the name alone.
    const opens = (LAYANAN_READERS as readonly string[]).includes(d.role);
    const href = (s: Service) => (opens ? `/layanan/${s.item_id}` : undefined);
    const text = (s: Service) => s.pending ? <StatusBadge tone="warning">{AFTERCARE_PENDING}</StatusBadge>
      : s.has_text === false ? <StatusBadge tone="neutral">Belum ada teks aftercare</StatusBadge>
      : s.has_text ? <StatusBadge tone="success">Teks aftercare aktif</StatusBadge> : undefined;
    return (
      <ListPage {...head} toolbar={inactive} state={d.services.length > 0 ? { kind: "rows" } : { kind: "empty", message: "Belum ada layanan. Tambahkan layanan di Katalog." }}>
        {d.services.every((s) => !text(s)) ? ( // names only: across the card, not one per line
          <SectionCard id="layanan" title={`Layanan (${d.services.length})`}>
            <ul aria-label="Layanan" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,16em),1fr))] gap-x-6 gap-y-4 p-0">
              {d.services.map((s) => <li key={s.item_id} className="min-w-0"><ItemCell name={s.name} href={href(s)} /></li>)}
            </ul>
          </SectionCard>
        ) : <TableOrRows label="Layanan" rows={d.services} rowKey={(s) => s.item_id}
          columns={[
            { id: "layanan", label: "Layanan", cell: (s) => <ItemCell name={s.name} href={href(s)} /> },
            { id: "teks", label: "Teks aftercare", cell: text },
          ]}
          row={(s) => <WorkRow key={s.item_id} name={s.name} href={href(s)} badge={text(s)} />} />}
        <p className={muted}>{d.services.some((s) => s.has_text !== null)
          ? `${d.services.filter((s) => s.has_text && !s.pending).length} dari ${d.services.length} layanan punya teks aktif.`
          : "Isi dan status teks dilihat Owner, Admin Pusat, Manajer dan Penanggung Jawab Klinik."}</p>
      </ListPage>
    );
  }

  if (part === "log" && d.log) {
    const stateText = STATE_FILTERS.find(([k]) => k === state)?.[1] ?? state;
    const applied: AppliedFilter[] = [
      ...(scenario ? [{ label: SCENARIO_LABEL[scenario], clearHref: q("skenario", null) }] : []),
      ...(state !== "all" ? [{ label: stateText, clearHref: q("status", null) }] : []),
    ];
    return (
      <ListPage {...head}
        toolbar={d.log.length === 0 && applied.length === 0 ? inactive : ( // nothing to filter yet
          <form method="get" action="/otomasi" className={FILTER_FORM}>
            {inactive && <div className="basis-full pb-2">{inactive}</div>}
            <input type="hidden" name="bagian" value="log" />
            <FilterFields applied={applied}>
              <Choice name="skenario" label="Skenario" value={scenario ?? ""} options={[["", "Semua skenario"], ...[...SCENARIOS.map(([k]) => k), "ulang_tahun", "ulasan"].map((k): [string, string] => [k, SCENARIO_LABEL[k]])]} />
              <Choice name="status" label="Status" value={state} options={STATE_FILTERS.map(([k, l]) => [k, k === "all" ? "Semua status" : l])} />
            </FilterFields>
          </form>
        )}
        state={d.log.length > 0 ? { kind: "rows" }
          : applied.length > 0 ? { kind: "filtered-empty", message: "Tidak ada pesan untuk filter ini.", clearHref: "/otomasi?bagian=log" }
          : { kind: "empty", art: <PesanSepiScene />, message: whatsappSending()
            ? "Belum ada pesan otomatis. Pesan dikirim saat skenarionya aktif, ada pasien yang memenuhi syaratnya, dan nomor WhatsApp klinik dapat mengirim."
            : "Belum ada pesan otomatis. Pesan masuk antrean saat skenarionya aktif dan ada pasien yang memenuhi syaratnya." }}>
        <TableOrRows label="Log pesan" rows={d.log} rowKey={(x) => x.id} columns={LOG_COLUMNS} row={(x) => (
          <WorkRow key={x.id} person name={receiver(x)} badge={delivery(x)} detail={`${SCENARIO_LABEL[x.scenario]} · ${x.branch_name} · Rencana ${planned(x)}`}>{why(x)}</WorkRow>
        )} />
        {d.log.some((x) => x.state === "unknown") && <p className={muted}>{UNKNOWN_HELP}</p>}
        {d.log.length >= 200 && <p role="status" className={muted}>Menampilkan 200 pesan terbaru. Pakai filter untuk mempersempit daftar.</p>}
      </ListPage>
    );
  }

  return (
    <ListPage {...head} state={{ kind: "rows" }}>
      {inactive}
      {part === "skenario" && <>
        {done && <SuccessNotice message={done} />}
        {d.draft && (
          <Notice id="usulan" tone="todo" role="region" aria-label="Usulan perubahan">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 font-normal text-foreground">
              <div role="status" className="grid min-w-0 gap-1">
                <p className="m-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]">Usulan dari {d.draft.proposer} menunggu keputusan Owner atau Admin Pusat</p>
                <p className="m-0 text-sm [overflow-wrap:anywhere]">Alasan: {d.draft.reason}</p>
              </div>
              {d.canChange && !d.draft.proposed_by_me && <DraftDecision ctx={d.ctx} draft={d.draft.id} mode="decide" />}
              {d.canPropose && d.draft.proposed_by_me && <DraftDecision ctx={d.ctx} draft={d.draft.id} mode="cancel" />}
            </div>
          </Notice>
        )}
        <ScenarioForm ctx={d.ctx} value={d.set19} mode={d.canChange ? "change" : d.canPropose && !d.draft ? "propose" : "read"} />
        <Templates ready={d.ready} made={d.made} ctx={d.canDraft ? d.ctx : null} />
      </>}
      {part === "pengingat" && (
        <section aria-labelledby="pengingat" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <div className="grid min-w-0 gap-1">
            <h2 id="pengingat" className="m-0 text-base font-semibold text-foreground">Aturan Pengingat Cabang</h2>
            <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">Pengingat dikirim sehari sebelum janji (H-1) dan pada hari janji (hari H). Janji baru juga mendapat pesan konfirmasi setelah templatnya disetujui Meta. Tidak dikirim pukul 21.00 sampai 07.00 waktu cabang. Pengingat yang lebih awal diatur di Skenario, baris Pengingat janji.</p>
          </div>
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,26em),1fr))] items-start gap-4">
            {d.set18.map((b) => <ReminderForm key={b.branch_id} ctx={d.ctx} branch={b.branch_id} branchName={b.branch} value={b.value} canChange={d.canChange} />)}
          </div>
        </section>
      )}
    </ListPage>
  );
}
export default function Page({ searchParams }: { searchParams: Promise<SP> }) {
  // the page owns the one main landmark (shell.tsx:177; as lead/page.tsx): content, permission and loading all render inside it
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={ABOUT.skenario} tabsPlace state={{ kind: "loading" }}><LoadingList /></ListPage>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
