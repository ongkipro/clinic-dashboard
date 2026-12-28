// Konsol Pengelola › Gangguan & Pengumuman (0399, VENDOR-PLAN item 7): what KlinikMu tells the clinics inside the app. Every console role reads it;
// Pemilik Platform and Dukungan write. Nothing is sent from here.
import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { StatusBadge } from "../../../components/ui/status-badge";
import { CLINIC_LIMIT_HOURS, deadline, KIND_LABEL, STATE, TELL_CLINIC_HOURS, timeLeft } from "../../../modules/vendor/notices/labels";
import { listNotices, type Notice } from "../../../modules/vendor/notices/notices";
import { consoleGate, vendorPool } from "../_lib/server";
import { Attentions, ConsoleShell, ListEmpty, mayOpen, PageHead, PermissionState, RefusedScreen, WhenCell, whenWib } from "../_lib/shell";
import s from "../_lib/console.module.css";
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
  return shell(
    <div className={s.page}>
      <PageHead href={HREF} title={TITLE} lead="Kabar dari KlinikMu yang tampil di aplikasi klinik, tanpa email atau WhatsApp."
        actions={writes && <Link prefetch={false} className={s.primary} href={`${HREF}/baru`}><Plus aria-hidden="true" className="size-4 shrink-0" />Buat Baru</Link>} />
      <Attentions items={[
        ...untold.map((n) => {
          const left = timeLeft(deadline(n.known_at!, TELL_CLINIC_HOURS), now);
          return { href: `${HREF}/${n.id}#data-pribadi`, goes: "Buka catatan data pribadi", text: `Klinik belum dikabari soal data pribadi: ${n.title} (${left.text} dari ${TELL_CLINIC_HOURS} jam, batas klinik ${CLINIC_LIMIT_HOURS} jam).` };
        }),
        stale.length > 0 && { href: stale.length === 1 ? `${HREF}/${stale[0].id}` : tab.key === "berlangsung" ? undefined : HREF, goes: "Buka", text: stale.length === 1 ? `Waktu selesainya sudah lewat: ${stale[0].title}.` : `${stale.length} kabar sudah lewat waktu selesainya dan belum ditutup.` },
        forOwner.length > 0 && tab.key !== "draf" && { href: `${HREF}?bagian=draf`, goes: "Buka draf", text: `${forOwner.length} draf untuk semua klinik menunggu Pemilik Platform.` },
      ]} />
      <section className={s.section} aria-label={tab.label}>
        <LinkTabs label="Bagian" items={tabs.map((t) => ({ label: t.label, href: t.key === "berlangsung" ? HREF : `${HREF}?bagian=${t.key}`, active: t.key === tab.key, count: all.filter(t.has).length }))} />
        {rows.length === 0 ? (
          <ListEmpty title={EMPTY[tab.key][0]} filtered={all.length > 0}>{EMPTY[tab.key][1]}</ListEmpty>
        ) : (
          <>
            <div className={s.tableWrap} role="region" aria-label={`${TITLE}: ${tab.label}`} tabIndex={0}>
              <table className={s.table}>
                <caption className="sr-only">{`${TITLE}: ${tab.label}`}</caption>
                <thead>
                  <tr><th scope="col">Judul</th><th scope="col">Untuk</th><th scope="col">Status</th><th scope="col">Mulai</th><th scope="col">{tab.key === "selesai" ? "Ditutup" : "Selesai"}</th></tr>
                </thead>
                <tbody>
                  {rows.map((n) => (
                    <tr key={n.id} data-notice={n.kind}>
                      <th scope="row">
                        <Link prefetch={false} className={s.rowLink} href={`${HREF}/${n.id}`}>{n.title}</Link>
                        <p className={s.help}>{line(n)}</p>
                      </th>
                      <td>{clinicsOf(n)}</td>
                      <td><StatusBadge tone={STATE[n.state].tone}>{STATE[n.state].label}</StatusBadge></td>
                      <td><WhenCell at={n.starts_at} /></td>
                      <td>{n.closed_at ? <WhenCell at={n.closed_at} /> : n.ends_at ? <WhenCell at={n.ends_at} before={overdue(n, now) ? "Lewat, " : ""} /> : "Belum diketahui"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className={s.cards} aria-label={`${TITLE}: ${tab.label}`}>
              {rows.map((n) => (
                <li key={n.id} className={s.card}>
                  <Link prefetch={false} className={s.rowLink} href={`${HREF}/${n.id}`}>{n.title}</Link>
                  <div><StatusBadge tone={STATE[n.state].tone}>{STATE[n.state].label}</StatusBadge></div>
                  <dl className={s.pairs}>
                    <div><dt>Jenis</dt><dd>{line(n)}</dd></div>
                    <div><dt>Untuk</dt><dd>{clinicsOf(n)}</dd></div>
                    <div><dt>Mulai</dt><dd>{whenWib(n.starts_at)}</dd></div>
                    <div><dt>{tab.key === "selesai" ? "Ditutup" : "Selesai"}</dt><dd>{endText(n, now)}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>,
  );
}
