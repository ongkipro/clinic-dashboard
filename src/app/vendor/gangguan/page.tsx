// Konsol Pengelola › Gangguan & Pengumuman (0399, VENDOR-PLAN item 7): what KlinikMu tells the clinics inside the app. Every console role reads it;
// Pemilik Platform and Dukungan write. Nothing is sent from here.
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { DataColumn } from "../../../components/templates/data-table";
import { ItemCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { buttonVariants } from "../../../components/ui/button";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge } from "../../../components/ui/status-badge";
import { CLINIC_LIMIT_HOURS, deadline, KIND_LABEL, STATE, TELL_CLINIC_HOURS, timeLeft } from "../../../modules/vendor/notices/labels";
import { listNotices, type Notice } from "../../../modules/vendor/notices/notices";
import { consoleGate, vendorPool } from "../_lib/server";
import { Attentions, ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, WhenCell, whenWib } from "../_lib/shell";
import { clinicsOf, endText, HREF, overdue } from "./words";

const TITLE = "Gangguan & Pengumuman";
export const metadata: Metadata = { title: TITLE };

const TABS = [
  { key: "berlangsung", label: "Berlangsung", has: (n: Notice) => n.published_at !== null && n.closed_at === null },
  { key: "draf", label: "Draf", has: (n: Notice) => n.state === "draft" },
  { key: "selesai", label: "Selesai", has: (n: Notice) => n.closed_at !== null },
] as const;
const EMPTY = {
  berlangsung: ["Tidak ada yang sedang berlangsung.", "Klinik tidak melihat kabar apa pun dari KlinikMu sekarang."],
  draf: ["Tidak ada draf.", "Draf belum terlihat oleh klinik sampai diterbitkan."],
  selesai: ["Belum ada yang selesai.", "Gangguan, pemeliharaan, dan pengumuman yang sudah ditutup tersimpan di sini."],
} as const;

export default async function GangguanPage({ searchParams }: { searchParams: Promise<{ bagian?: string | string[] }> }) {
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const { user } = gate;
  const shell = (body: React.ReactNode) => <ConsoleShell user={user} current={HREF}>{body}</ConsoleShell>;
  if (!mayOpen(user.roles, HREF)) return shell(<PermissionState title={TITLE} href={HREF} />);
  const r = await listNotices(await vendorPool(), gate.caller);
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const writes = user.roles.some((x) => x === "platform_owner" || x === "support");
  const now = new Date();
  const all = r.data.rows;
  const tabs = TABS.filter((t) => t.key !== "draf" || writes);
  const asked = (await searchParams).bagian;
  const tab = tabs.find((t) => t.key === asked) ?? tabs[0];
  const rows = all.filter(tab.has);
  const open = all.filter(TABS[0].has);
  // An open clock: the clinic was not told yet. It keeps running after the repair.
  const untold = all.filter((n) => n.personal_data && !n.told_at && n.known_at);
  const stale = open.filter((n) => overdue(n, now));
  const forOwner = user.roles.includes("platform_owner") ? all.filter((n) => n.state === "draft" && n.audience === "all") : [];
  const line = (n: Notice) => `${KIND_LABEL[n.kind]}${n.state === "draft" ? `, ditulis ${n.created_by ?? "tim KlinikMu"}` : ""}`;
  const end = tab.key === "selesai" ? "Ditutup" : "Selesai";
  const state = (n: Notice) => <StatusBadge tone={STATE[n.state].tone}>{STATE[n.state].label}</StatusBadge>;
  const columns: [DataColumn<Notice>, ...DataColumn<Notice>[]] = [
    { id: "judul", label: "Judul", cell: (n) => <ItemCell name={n.title} href={`${HREF}/${n.id}`} code={line(n)} /> },
    { id: "untuk", label: "Untuk", cell: clinicsOf },
    { id: "status", label: "Status", cell: state },
    { id: "mulai", label: "Mulai", cell: (n) => <WhenCell at={n.starts_at} /> },
    { id: "selesai", label: end, cell: (n) => (n.closed_at ? <WhenCell at={n.closed_at} /> : n.ends_at ? <WhenCell at={n.ends_at} before={overdue(n, now) ? "Lewat, " : ""} /> : "Belum diketahui") },
  ];
  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead href={HREF} title={TITLE} lead="Kabar dari KlinikMu yang tampil di aplikasi klinik, tanpa email atau WhatsApp."
        actions={writes && <Link prefetch={false} className={`${buttonVariants()} no-underline`} href={`${HREF}/baru`}><Plus aria-hidden="true" />Buat Baru</Link>} />
      <Attentions items={[
        ...untold.map((n) => {
          const left = timeLeft(deadline(n.known_at!, TELL_CLINIC_HOURS), now);
          return { href: `${HREF}/${n.id}#data-pribadi`, goes: "Buka catatan data pribadi", text: `Klinik belum dikabari soal data pribadi: ${n.title} (${left.text} dari ${TELL_CLINIC_HOURS} jam, batas klinik ${CLINIC_LIMIT_HOURS} jam).` };
        }),
        stale.length > 0 && { href: stale.length === 1 ? `${HREF}/${stale[0].id}` : tab.key === "berlangsung" ? undefined : HREF, goes: "Buka", text: stale.length === 1 ? `Waktu selesainya sudah lewat: ${stale[0].title}.` : `${stale.length} kabar sudah lewat waktu selesainya dan belum ditutup.` },
        forOwner.length > 0 && tab.key !== "draf" && { href: `${HREF}?bagian=draf`, goes: "Buka draf", text: `${forOwner.length} draf untuk semua klinik menunggu Pemilik Platform.` },
      ]} />
      <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-label={tab.label}>
        <LinkTabs label="Bagian" items={tabs.map((t) => ({ label: t.label, href: t.key === "berlangsung" ? HREF : `${HREF}?bagian=${t.key}`, active: t.key === tab.key, count: all.filter(t.has).length }))} />
        {rows.length === 0 ? (
          <ListEmpty title={EMPTY[tab.key][0]} filtered={all.length > 0}>{EMPTY[tab.key][1]}</ListEmpty>
        ) : (
          <TableOrRows
            label={`${TITLE}: ${tab.label}`}
            columns={columns}
            rows={rows}
            rowKey={(n) => n.id}
            mark={(n) => ({ "data-notice": n.kind })}
            row={(n) => (
              <WorkRow key={n.id} name={n.title} href={`${HREF}/${n.id}`} detail={line(n)} badge={state(n)}>
                <p className={FIELD_HINT}>{`Untuk ${clinicsOf(n)} · Mulai ${whenWib(n.starts_at)} · ${end} ${endText(n, now)}`}</p>
              </WorkRow>
            )}
          />
        )}
      </section>
    </div>,
  );
}
