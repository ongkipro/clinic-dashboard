// Konsol Pengelola › Gangguan & Pengumuman › one notice: what the clinic reads, its news, its next step, and for a gangguan the record of
// personal data with its two clocks. The page tells what was recorded; it decides nothing about the law.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CardNote } from "../../../../components/dashboard/section-card";
import { Facts } from "../../../../components/templates/facts";
import { FormColumns, FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { buttonVariants } from "../../../../components/ui/button";
import { FIELD_HINT } from "../../../../components/ui/form-styles";
import { Notice } from "../../../../components/ui/notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { NoticeLine } from "../../../../components/shell/notice-line";
import { CLINIC_LIMIT_HOURS, deadline, KIND_LABEL, STATE, TELL_CLINIC_HOURS, timeLeft, TOLD_HOW } from "../../../../modules/vendor/notices/labels";
import { readNotice } from "../../../../modules/vendor/notices/notices";
import { call, consoleGate, vendorPool } from "../../_lib/server";
import { Attention, ConsoleShell, mayOpen, PageHead, PermissionState, RefusedScreen, whenWib } from "../../_lib/shell";
import { openClinics, type TenantRow } from "../../tenant/tenant-list";
import { NoticeForm } from "../notice-form";
import { clinicsOf, endText, HREF, overdue, toPicker } from "../words";
import { DataRecordForm, DraftActions, NewsForm } from "./actions";
import { NO_NAME } from "../../../../modules/vendor/home/labels";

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
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageHead href={HREF} title="Ubah Draf" lead="Klinik belum membacanya sampai diterbitkan." />
        <NoticeForm key={n.version} draft={n} startsAt={toPicker(n.starts_at)} endsAt={ends} now={toPicker(now)} owner={owner} clinics={openClinics(t.data.rows)} />
      </div>,
    );
  }

  const seesData = n.kind === "incident" && n.published_at !== null && n.personal_data !== undefined;
  const clock = (label: string, hours: number, met: string | null | undefined) => {
    const until = deadline(n.known_at!, hours), left = timeLeft(until, now), late = met ? Date.parse(met) > until.getTime() : left.late;
    return [label, (
      <span key="jam" className="flex flex-wrap items-center gap-2">
        <span>{whenWib(until)}</span>
        {met === undefined ? <StatusBadge tone={left.late ? "danger" : "warning"}>{left.text}</StatusBadge>
          : <StatusBadge tone={late ? "danger" : met ? "success" : "warning"}>{met ? (late ? "Dikabari terlambat" : "Dikabari tepat waktu") : left.text}</StatusBadge>}
      </span>
    )] as const;
  };
  const news = updates.find((u) => u.body && !u.record);
  return shell(
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead href={HREF} title={n.title} badge={<StatusBadge tone={STATE[n.state].tone}>{STATE[n.state].label}</StatusBadge>} lead={`${KIND_LABEL[n.kind]} untuk ${n.audience === "all" ? "semua klinik" : clinicsOf(n)}`}
        actions={draft && writes && <Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`} href={`${HREF}/${n.id}?ubah=1`}>Ubah Draf</Link>} />
      {done && <Notice tone="success">{done}</Notice>}
      {overdue(n, now) && <Attention href={writes ? "#kabar" : undefined} goes="Tambah kabar">{n.kind === "incident" || n.state === "running" ? "Perkiraan selesainya sudah lewat. Beri kabar baru atau tutup." : "Waktu selesainya sudah lewat, jadi klinik tidak melihatnya lagi. Tutup bila memang sudah selesai."}</Attention>}
      <FormColumns
        side={
          <>
            <FormSection id="ringkasan" title="Ringkasan" stacked>
              <Facts rows={[
                ["Mulai", whenWib(n.starts_at)],
                [n.closed_at ? "Ditutup" : n.kind === "incident" ? "Perkiraan selesai" : "Selesai", endText(n, now)],
                ["Ditulis", n.created_by ?? "Tim KlinikMu"],
                n.published_at && ["Diterbitkan", `${n.published_by ?? "Tim KlinikMu"}, ${whenWib(n.published_at)}`],
                n.audience === "chosen" && [`Klinik (${n.clinics.length})`, (
                  <ul key="klinik" className="m-0 grid list-none gap-1 p-0">
                    {n.clinics.map((c) => <li key={c.id}><ItemCell name={c.name ?? NO_NAME} href={`/vendor/tenant/${c.id}`} /></li>)}
                  </ul>
                )],
              ]} />
            </FormSection>
            {seesData && (
              <FormSection id="data-pribadi" title="Data pribadi" stacked
                description={n.personal_data === null ? "Belum dicatat apakah gangguan ini menyangkut data pribadi." : !n.personal_data ? "Dicatat: tidak menyangkut data pribadi." : undefined}>
                {n.personal_data && (
                  <>
                    <Facts rows={[
                      ["KlinikMu tahu", whenWib(n.known_at!)],
                      clock(`Batas mengabari klinik (${TELL_CLINIC_HOURS} jam)`, TELL_CLINIC_HOURS, n.told_at),
                      clock("Batas klinik ke pasien dan lembaga (3 x 24 jam)", CLINIC_LIMIT_HOURS, undefined),
                      ["Klinik dikabari", n.told_at ? `${whenWib(n.told_at)}, lewat ${TOLD_HOW[n.told_how ?? ""] ?? "pesan"} ke ${n.told_to}` : "Belum"],
                    ]} />
                    <p className={FIELD_HINT}>Batas 24 jam adalah aturan KlinikMu sendiri. Batas 3 x 24 jam milik klinik (UU 27/2022 Pasal 46 ayat 1). Halaman ini hanya mencatat.</p>
                  </>
                )}
                {writes && (
                  <div>
                    <DataRecordForm key={n.version} id={n.id} version={n.version} now={toPicker(now)}
                      value={{ personal: n.personal_data ?? null, known: n.known_at ? toPicker(n.known_at) : "", told: n.told_at ? toPicker(n.told_at) : "", how: n.told_how ?? "whatsapp", to: n.told_to ?? "" }} />
                  </div>
                )}
              </FormSection>
            )}
          </>
        }
      >
        <FormSection id="isi" title={open ? "Yang dibaca klinik sekarang" : draft ? "Yang akan dibaca klinik" : "Yang dibaca klinik sampai ditutup"} stacked>
          <NoticeLine open notice={{ ...n, news: news?.body ?? null, news_at: news?.at ?? null }} />
        </FormSection>
        {draft && writes && <DraftActions id={n.id} version={n.version} kind={n.kind} started={Date.parse(n.starts_at) <= now.getTime()} audience={n.audience === "all" ? "semua klinik" : clinicsOf(n)} mayPublish={n.audience === "chosen" || owner} />}
        {open && writes && <NewsForm key={n.version} id={n.id} version={n.version} kind={n.kind} state={n.state} started={Date.parse(n.starts_at) <= now.getTime()} ends={ends} />}
        <FormSection id="riwayat" title="Riwayat" stacked>
          {updates.length === 0 ? <CardNote>{`Draf dibuat ${n.created_by ?? "tim KlinikMu"}, ${whenWib(n.created_at)}.`}</CardNote> : (
            <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
              {updates.map((u) => (
                <li key={u.id} className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
                    <p className="m-0 text-sm whitespace-pre-line [overflow-wrap:anywhere]">
                      {u.record ? (u.record.personal_data ? `Catatan: menyangkut data pribadi${u.record.told_at ? `, klinik dikabari ${whenWib(u.record.told_at)}` : ", klinik belum dikabari"}` : "Catatan: tidak menyangkut data pribadi")
                        : u.body ?? (u.state === "withdrawn" ? "Draf dibuang" : "Diterbitkan")}
                    </p>
                    <p className={FIELD_HINT}>{`${u.by}, ${whenWib(u.at)}${u.ends_at ? `. Perkiraan selesai menjadi ${whenWib(u.ends_at)}` : ""}`}</p>
                  </div>
                  {u.record ? <StatusBadge tone="neutral">Hanya KlinikMu</StatusBadge> : <StatusBadge tone={STATE[u.state].tone}>{STATE[u.state].label}</StatusBadge>}
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      </FormColumns>
    </div>,
  );
}
