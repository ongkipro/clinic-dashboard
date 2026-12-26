// Pesan › Percakapan (UX-17, 17:56, 19:163, PR-28; T-090): the shared WhatsApp inbox, unanswered chats first with the longest wait on
// top (inbox_list, 0202) — filters (Semua, Belum Dibalas with its count, Belum Ditugaskan, Milikku, label,
// Selesai), search by name or number and pages of 50 (inbox_page, 0482), the 24 h window and the reply-pending marker per conversation. CS, FO/cashier, BC and manager work it; the owner reads it.
// Message bodies never show in the list (W-10: only the thread opens them).
import { BadgePercent, Stethoscope, Tags } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { SecondTrack } from "../../../components/templates/own-tabs";
import { ListPage, PageTitle } from "../../../components/templates/templates";
import { NotActive } from "../../../components/ui/not-active";
import { LoadingList } from "../../../components/ui/states";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { PesanSepiScene } from "../../../components/art/scenes";
import { inboxSending } from "../../../lib/sending";
import { READERS } from "../jadwal/dokter/schedule";
import { Inbox } from "./conversations";
import { loadInbox } from "./data";
import { FILTERS, labelText, SEGMENTS, unansweredText } from "./labels";

export const metadata: Metadata = { title: "Pesan" };
const TITLE = "Pesan";
const ABOUT = "Percakapan WhatsApp dengan pasien, yang paling lama menunggu di atas.";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const FILTER = /^(all|unanswered|unassigned|mine|closed|label:[a-z][a-z0-9_]{1,30})$/;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const filter = typeof sp.filter === "string" && FILTER.test(sp.filter) ? sp.filter : "all";
  const page = typeof sp.hal === "string" && /^[1-9]\d{0,3}$/.test(sp.hal) ? Number(sp.hal) : 1;
  const hrefOf = (n: number) => { const q = new URLSearchParams({ ...(filter !== "all" ? { filter } : {}), ...(n > 1 ? { hal: String(n) } : {}) }).toString(); return q ? `/pesan?${q}` : "/pesan"; };
  const d = await loadInbox(filter, page);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") {
    if (d.role && SEGMENTS(d.role, "templat").length) redirect(SEGMENTS(d.role, "templat")[0].href);
    return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "percakapan WhatsApp", page: "/pesan", role: d.role }} />;
  }
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Percakapan belum bisa dimuat.", retryHref: "/pesan" }} />;
  const l = d.d;
  if (page > 1 && l.conversations.length === 0) redirect(hrefOf(1)); // the page went away while it was open
  const segs = SEGMENTS(d.role, "percakapan");
  const filters = [...FILTERS.map(([k, label]) => ({ label, count: k === "unanswered" ? l.unanswered : undefined, href: k === "all" ? "/pesan" : `/pesan?filter=${k}`, active: filter === k })),
    ...(filter.startsWith("label:") ? [{ label: `Label ${labelText(filter.slice(6))}`, href: `/pesan?filter=${filter}`, active: true }] : [])];
  const unanswered = unansweredText(d.unanswered);
  const none = l.conversations.length === 0;
  // An inbox with no open conversation has nothing to filter; the finished ones stay one tap away.
  const quiet = filter === "all" && none;
  return (
    // "Dokternya ada kapan?" and "berapa harganya?" are asked here; both pages have a text to paste into the reply.
    <ListPage as="section" title={TITLE} subtitle={ABOUT} secondary={READERS.includes(d.role) ? [{ label: "Jadwal Dokter", href: "/jadwal/dokter", icon: <Stethoscope aria-hidden="true" /> }, { label: "Daftar Harga", href: "/katalog/harga", icon: <Tags aria-hidden="true" /> }, { label: "Promo Berlaku", href: "/katalog/promo", icon: <BadgePercent aria-hidden="true" /> }] : undefined}
      tabs={segs.length > 1 ? segs : undefined} tabsLabel="Bagian Pesan" filters={none && !quiet ? filters : undefined}
      toolbar={<>
        {!inboxSending() && <NotActive>Kirim pesan WhatsApp belum aktif. Balasan dari halaman ini tidak dikirim ke pasien.</NotActive>}
        {unanswered && <p role="status" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-warning [overflow-wrap:anywhere]">{unanswered}</p>}
        {!l.can_write && <p className={muted}>Mode baca: Owner melihat percakapan tanpa membalas.</p>}
      </>}
      state={quiet ? { kind: "empty", art: <PesanSepiScene />, message: "Belum ada percakapan yang terbuka. Pesan WhatsApp yang masuk ke nomor klinik muncul di sini.", action: "Lihat Percakapan Selesai", actionHref: "/pesan?filter=closed" }
        : none ? { kind: "filtered-empty", message: "Tidak ada percakapan untuk filter ini.", clearHref: "/pesan" } : { kind: "rows" }}>
      <Inbox list={{ label: "Daftar percakapan" }} tools={<SecondTrack label="Tampilan" items={filters} />} l={l} zoneOf={d.zoneOf} ctx={d.ctx} page={page} href={hrefOf} />
    </ListPage>
  );
}

export default function PesanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} subtitle={ABOUT} tabs={{ label: "", items: [], place: true }} /><LoadingList rows={5} label="Memuat percakapan" /></>}>
        <Body searchParams={searchParams} />
        <WorklistRefresh />{/* a new chat appears by itself */}
      </Suspense>
    </main>
  );
}
