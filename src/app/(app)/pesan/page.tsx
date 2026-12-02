// Pesan › Percakapan (UX-17, 17:56, 19:163, PR-28; T-090): the shared WhatsApp inbox — filters (Semua, Belum Ditugaskan, Milikku, label,
// Selesai), the 24 h window and the reply-pending marker per conversation. CS, FO/cashier, BC and manager work it; the owner reads it.
// Message bodies never show in the list (W-10: only the thread opens them).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle, Row, RowList } from "../../../components/templates/templates";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { loadInbox } from "./data";
import { Empty } from "../jadwal/daftar/view";
import { FILTERS, phone, SEGMENTS, when } from "./labels";

export const metadata: Metadata = { title: "Pesan — Clinic Dashboard" };
const TITLE = "Pesan";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const FILTER = /^(all|unassigned|mine|closed|label:[a-z][a-z0-9_]{1,30})$/;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const filter = typeof sp.filter === "string" && FILTER.test(sp.filter) ? sp.filter : "all";
  const d = await loadInbox(filter);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") {
    if (d.role && SEGMENTS(d.role, "templat").length) redirect(SEGMENTS(d.role, "templat")[0].href);
    return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "percakapan WhatsApp" }} />;
  }
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Percakapan belum bisa dimuat.", retryHref: "/pesan" }} />;
  const l = d.d;
  const segs = SEGMENTS(d.role, "percakapan");
  const chips = [...FILTERS.map(([k, label]) => ({ label, href: k === "all" ? "/pesan" : `/pesan?filter=${k}`, active: filter === k })),
    ...(filter.startsWith("label:") ? [{ label: `Label ${filter.slice(6)}`, href: `/pesan?filter=${filter}`, active: true }] : [])];
  const rows = l.conversations;
  // The section bar sits under the title in every state (C-13; review r1 P2-1); the filters follow it as their own chip row.
  const nav = segs.length > 1 && <LinkTabs as="nav" label="Bagian Pesan" ariaCurrent="page" items={segs} />;
  return (
    <ListPage as="section" title={TITLE} state={{ kind: "rows" }}>
      {nav}
      <LinkTabs as="nav" label="Saring percakapan" variant="pills" ariaCurrent="true" items={chips} />
      {!l.can_write && <p className={muted}>Mode baca: Owner melihat percakapan tanpa membalas.</p>}
      {rows.length === 0 && (filter !== "all"
        ? <Empty message="Tidak ada percakapan untuk filter ini." action={{ label: "Hapus Filter", href: "/pesan" }} />
        : <Empty message="Belum ada percakapan. Pesan WhatsApp yang masuk muncul di sini; bila belum ada nomor WhatsApp yang aktif, lihat Pesan › Nomor."
            action={segs.some((x) => x.href === "/pesan/nomor") ? { label: "Lihat Nomor WhatsApp", href: "/pesan/nomor" } : undefined} />)}
      {rows.length > 0 && <RowList label="Percakapan">
        {rows.map((c) => (
          <Row key={c.id} href={`/pesan/${c.id}`} title={c.patient_name ?? c.contact_name ?? phone(c.contact_wa_id)}
            subtitle={[c.branch_name ?? "Belum diarahkan ke cabang", c.assignee_name ? `Ditangani ${c.assignee_name}` : "Belum ditugaskan",
              `Terakhir ${when(c.last_activity_at)}`].join(" · ")}>
            <div className="flex min-w-0 flex-wrap gap-2">
              {c.awaiting_reply && <StatusBadge tone="warning">Menunggu balasan</StatusBadge>}
              <StatusBadge tone={c.window_open ? "success" : "neutral"}>{c.window_open ? "Jendela 24 jam terbuka" : "Hanya template"}</StatusBadge>
              {c.labels.map((x) => <StatusBadge key={x} tone="neutral">{x}</StatusBadge>)}
            </div>
          </Row>
        ))}
      </RowList>}
      <p className={muted}>{`Target respons pertama ${l.sla_minutes} menit (Pengaturan › Komunikasi).`}</p>
    </ListPage>
  );
}

export default function PesanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={5} label="Memuat percakapan" /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
