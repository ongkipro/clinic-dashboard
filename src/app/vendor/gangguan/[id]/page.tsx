// Konsol Pengelola › Gangguan & Pengumuman › one notice: what the clinic reads, its news, its next step, and for a gangguan the record of
// personal data with its two clocks. The page tells what was recorded; it decides nothing about the law.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { NoticeLine } from "../../../../components/shell/notice-line";
import { CLINIC_LIMIT_HOURS, deadline, KIND_LABEL, STATE, TELL_CLINIC_HOURS, timeLeft, TOLD_HOW } from "../../../../modules/vendor/notices/labels";
import { readNotice } from "../../../../modules/vendor/notices/notices";
import { call, consoleGate, vendorPool } from "../../_lib/server";
import { Attention, ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../../_lib/shell";
import s from "../../_lib/console.module.css";
import { openClinics, type TenantRow } from "../../tenant/tenant-list";
import { NoticeForm } from "../notice-form";
import { clinicsOf, endText, HREF, overdue, toPicker } from "../words";
import { DataRecordForm, DraftActions, NewsForm } from "./actions";

export const metadata: Metadata = { title: "Gangguan & Pengumuman" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DONE: Record<string, string> = { draf: "Draf disimpan. Klinik belum membacanya.", terbit: "Sudah tampil di aplikasi klinik.", kabar: "Kabar ditambahkan.", tutup: "Sudah ditutup dan hilang dari aplikasi klinik.",
  tarik: "Sudah ditarik.", data: "Catatan data pribadi disimpan." };

export default async function NoticePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string | string[]; ubah?: string | string[] }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const gate = await consoleGate();
  if (gate.kind === "signed-out") redirect("/vendor/masuk");
  if (gate.kind === "enrol-totp") redirect("/vendor/aktifkan-2fa");
  if (gate.kind === "refused") return <RefusedScreen reason={gate.reason} />;
  const { user } = gate;
  if (!mayOpen(user.roles, HREF)) return <ConsoleShell user={user} current={HREF}><PermissionState title="Gangguan & Pengumuman" href={HREF} /></ConsoleShell>;
  const r = await readNotice(await vendorPool(), gate.caller, id);
  if (!r.ok && r.code === "ERR_NOT_FOUND") notFound();
  if (!r.ok) return <RefusedScreen reason={r.reason ?? "forbidden"} />;
  const { notice: n, updates } = r.data;
  const sp = await searchParams;
  const done = typeof sp.ok === "string" && Object.hasOwn(DONE, sp.ok) ? DONE[sp.ok] : undefined;
  const owner = user.roles.includes("platform_owner"), writes = owner || user.roles.includes("support");
  const now = new Date();
  const draft = n.state === "draft", open = n.published_at !== null && n.closed_at === null;
  const ends = n.ends_at ? toPicker(n.ends_at) : "";
  const shell = (body: React.ReactNode) => <ConsoleShell user={user} current={HREF} leaf={n.title}>{body}</ConsoleShell>;

  if (draft && writes && sp.ubah === "1") {
    const t = await call<{ rows: TenantRow[] }>("vendor_console_tenants", gate.caller);
    if (!t.ok) return <RefusedScreen reason={t.reason ?? "forbidden"} />;
    return shell(
      <div className={s.page}>
        <PageHead href={HREF} title="Ubah Draf" lead="Klinik belum membacanya sampai diterbitkan." />
        <NoticeForm key={n.version} draft={n} startsAt={toPicker(n.starts_at)} endsAt={ends} now={toPicker(now)} owner={owner} clinics={openClinics(t.data.rows)} />
      </div>,
    );
  }

  const seesData = n.kind === "incident" && n.published_at !== null && n.personal_data !== undefined;
  const clock = (label: string, hours: number, met: string | null | undefined) => {
    const until = deadline(n.known_at!, hours), left = timeLeft(until, now), late = met ? Date.parse(met) > until.getTime() : left.late;
    return (
      <div>
        <dt>{label}</dt>
        <dd className="flex flex-wrap items-center justify-end gap-2">
          <span>{whenWib(until)}</span>
          {met === undefined ? <StatusBadge tone={left.late ? "danger" : "warning"}>{left.text}</StatusBadge>
            : <StatusBadge tone={late ? "danger" : met ? "success" : "warning"}>{met ? (late ? "Dikabari terlambat" : "Dikabari tepat waktu") : left.text}</StatusBadge>}
        </dd>
      </div>
    );
  };
  return shell(
    <div className={s.page}>
      <PageHead href={HREF} title={n.title} badge={<StatusBadge tone={STATE[n.state].tone}>{STATE[n.state].label}</StatusBadge>} lead={`${KIND_LABEL[n.kind]} untuk ${n.audience === "all" ? "semua klinik" : clinicsOf(n)}`}
        actions={draft && writes && <Link prefetch={false} className={s.plain} href={`${HREF}/${n.id}?ubah=1`}>Ubah Draf</Link>} />
      {done && <p className={s.notice} role="status">{done}</p>}
      {overdue(n, now) && <Attention href={writes ? "#kabar" : undefined} goes="Tambah kabar">{n.kind === "incident" || n.state === "running" ? "Perkiraan selesainya sudah lewat. Beri kabar baru atau tutup." : "Waktu selesainya sudah lewat, jadi klinik tidak melihatnya lagi. Tutup bila memang sudah selesai."}</Attention>}
      <div className={s.columns}>
        <div className={s.stack}>
          <section className={s.section} aria-labelledby="isi">
            <h2 id="isi" className={s.sectionTitle}>{open ? "Yang dibaca klinik sekarang" : draft ? "Yang akan dibaca klinik" : "Yang dibaca klinik sampai ditutup"}</h2>
            <NoticeLine open notice={{ ...n, news: updates.find((u) => u.body && !u.record)?.body ?? null, news_at: updates.find((u) => u.body && !u.record)?.at ?? null }} />
          </section>
          {draft && writes && <DraftActions id={n.id} version={n.version} kind={n.kind} started={Date.parse(n.starts_at) <= now.getTime()} audience={n.audience === "all" ? "semua klinik" : clinicsOf(n)} mayPublish={n.audience === "chosen" || owner} />}
          {open && writes && <NewsForm key={n.version} id={n.id} version={n.version} kind={n.kind} state={n.state} started={Date.parse(n.starts_at) <= now.getTime()} ends={ends} />}
          <section className={updates.length === 0 ? s.box : s.section} aria-labelledby="riwayat">
            <h2 id="riwayat" className={s.sectionTitle}>Riwayat</h2>
            {updates.length === 0 ? <p className={s.boxMuted}>{`Draf dibuat ${n.created_by ?? "tim KlinikMu"}, ${whenWib(n.created_at)}.`}</p> : (
              <ul className={`${s.facts} list-none`}>
                {updates.map((u) => (
                  <li key={u.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                    <div className="min-w-0 flex-[1_1_16rem]">
                      <p className={`${s.boxText} whitespace-pre-line`}>
                        {u.record ? (u.record.personal_data ? `Catatan: menyangkut data pribadi${u.record.told_at ? `, klinik dikabari ${whenWib(u.record.told_at)}` : ", klinik belum dikabari"}` : "Catatan: tidak menyangkut data pribadi")
                          : u.body ?? (u.state === "withdrawn" ? "Draf dibuang" : "Diterbitkan")}
                      </p>
                      <p className={s.boxMuted}>{`${u.by}, ${whenWib(u.at)}${u.ends_at ? `. Perkiraan selesai menjadi ${whenWib(u.ends_at)}` : ""}`}</p>
                    </div>
                    {u.record ? <StatusBadge tone="neutral">Hanya KlinikMu</StatusBadge> : <StatusBadge tone={STATE[u.state].tone}>{STATE[u.state].label}</StatusBadge>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <div className={s.side}>
          <section className={s.section} aria-labelledby="ringkasan">
            <h2 id="ringkasan" className={s.sectionTitle}>Ringkasan</h2>
            <dl className={s.facts}>
              <div><dt>Mulai</dt><dd>{whenWib(n.starts_at)}</dd></div>
              <div><dt>{n.closed_at ? "Ditutup" : n.kind === "incident" ? "Perkiraan selesai" : "Selesai"}</dt><dd>{endText(n, now)}</dd></div>
              <div><dt>Ditulis</dt><dd>{n.created_by ?? "Tim KlinikMu"}</dd></div>
              {n.published_at && <div><dt>Diterbitkan</dt><dd>{`${n.published_by ?? "Tim KlinikMu"}, ${whenWib(n.published_at)}`}</dd></div>}
            </dl>
            {n.audience === "chosen" && (
              <>
                <h3 className={s.label}>{`Klinik (${n.clinics.length})`}</h3>
                <ul className="m-0 grid list-none gap-1 p-0 text-sm">
                  {n.clinics.map((c) => <li key={c.id}><Link prefetch={false} className={s.rowLink} href={`/vendor/tenant/${c.id}`}>{c.name ?? "Belum ada nama badan usaha"}</Link></li>)}
                </ul>
              </>
            )}
          </section>
          {seesData && (
            <section className={n.personal_data ? s.section : s.box} aria-labelledby="data-pribadi">
              <h2 id="data-pribadi" className={`${s.sectionTitle} scroll-mt-20`}>Data pribadi</h2>
              {n.personal_data === null ? <p className={s.boxMuted}>Belum dicatat apakah gangguan ini menyangkut data pribadi.</p>
                : !n.personal_data ? <p className={s.boxMuted}>Dicatat: tidak menyangkut data pribadi.</p> : (
                  <dl className={s.facts}>
                    <div><dt>KlinikMu tahu</dt><dd>{whenWib(n.known_at!)}</dd></div>
                    {clock(`Batas mengabari klinik (${TELL_CLINIC_HOURS} jam)`, TELL_CLINIC_HOURS, n.told_at)}
                    {clock(`Batas klinik ke pasien dan lembaga (3 x 24 jam)`, CLINIC_LIMIT_HOURS, undefined)}
                    <div><dt>Klinik dikabari</dt><dd>{n.told_at ? `${whenWib(n.told_at)}, lewat ${TOLD_HOW[n.told_how ?? ""] ?? "pesan"} ke ${n.told_to}` : "Belum"}</dd></div>
                  </dl>
                )}
              {n.personal_data && <p className={s.help}>Batas 24 jam adalah aturan KlinikMu sendiri. Batas 3 x 24 jam milik klinik (UU 27/2022 Pasal 46 ayat 1). Halaman ini hanya mencatat.</p>}
              {writes && <DataRecordForm key={n.version} id={n.id} version={n.version} now={toPicker(now)}
                value={{ personal: n.personal_data ?? null, known: n.known_at ? toPicker(n.known_at) : "", told: n.told_at ? toPicker(n.told_at) : "", how: n.told_how ?? "whatsapp", to: n.told_to ?? "" }} />}
            </section>
          )}
        </div>
      </div>
    </div>,
  );
}
