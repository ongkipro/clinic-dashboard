// Halaman Pasien (VF-3; PR-70, T-096, UX-51 patient pages; migration 0507), on the booking host only. The link comes from the aftercare message, from the
// clinic or from an online booking; before the code only clinic, branch and the masked phone show. Behind it: the next appointments, health questions before
// the visit, a word to the clinic, sessions left, the plan, products at home, aftercare and receipts. No diagnosis, no photo but a new one of her own, no staff session, no
// tracking, no third-party script (AGENTS.md, PRIV-10); the tenant accent only (UI-8).
import { MapPin, MessageCircle, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense, type CSSProperties, type ReactNode } from "react";
import { ClinicLine } from "../../../../components/clinic-line";
import { EdgePage } from "../../../../components/edge-page";
import { aftercarePage, sessionCookie } from "../../../../modules/crm/aftercare/aftercare";
import { payments, type PageAppointment, type PagePayment, type PatientPageContent } from "../../../../modules/crm/patient-page/page";
import { logFailure } from "../../../../lib/log";
import { appPool } from "../../../../modules/org/context/store";
import { waNumber, zoneLabel } from "../../../../modules/public-site/links";
import { openBooking, siteLogo } from "../../../../modules/public-site/patient-head";
import { isSimulatedBody, receiptLines } from "../../../(app)/kasir/struk/body";
import { simulatedLines } from "../../../(app)/kasir/struk/correction";
import { STORE_LABEL } from "../../../(app)/apotek/labels";
import { onlineState } from "../../../../modules/clinical/online/checks";
import { lineNotes, PARTS } from "../../../../modules/clinical/routine/words";
import { OUTCOME, type OnlineState } from "../../../../modules/clinical/online/words";
import { CAN_TEXT, depositText, paidText, QUESTIONS, REQUEST_TEXT, rp, STATE_TEXT } from "./labels";
import { AskForm, Instructions, LeavePage, OnlineCheckForm, PayDeposit, PhoneNow, PrevisitForm, ProductsAgain, VisitActions } from "./opened";
import { OtpFlow } from "./otp-flow";
import "../../../../styles/site.css";
import { readableAccent } from "../../../../styles/tokens";
import { buttonVariants } from "../../../../components/ui/button";

export const metadata: Metadata = { title: "Halaman Pasien", robots: { index: false, follow: false }, referrer: "no-referrer" };

// The share of the width leaves room for whole words on a phone with 200 % text; at normal size it hardly binds.
const shell = "min-h-dvh bg-[var(--bg-grouped)] px-[min(1rem,4.5vw)] pb-10 pt-[max(env(safe-area-inset-top),32px)] text-[var(--label)] min-[700px]:px-5";
const panel = "mx-auto grid w-full max-w-[640px] grid-cols-[minmax(0,1fr)] gap-6 [overflow-wrap:anywhere]";
const card = "grid min-w-0 content-start gap-4 rounded-[var(--radius-group)] bg-[var(--surface)] p-[min(1rem,4.5vw)]";
// Never wider than "Perawatan" fits on a phone: with doubled text the word broke in the middle.
const title = "m-0 text-[min(2rem,14.5vw)] font-bold leading-tight";
const quiet = "m-0 text-[0.94rem] text-[var(--label-2)]";
const list = "m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-0 divide-y divide-[var(--separator)] p-0 [&>li]:py-3 [&>li:first-child]:pt-0 [&>li:last-child]:pb-0";
const warning = "m-0 flex items-start gap-2 rounded-[var(--radius-group)] bg-[var(--warning-soft)] p-4 text-[var(--warning)]";
const warningIcon = <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0" />;
// A calendar day (YYYY-MM-DD) is read and written in UTC so it never shifts.
const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "UTC" });
const dayOf = (d: string) => day.format(new Date(`${d}T00:00:00Z`));
const at = (iso: string, tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("id-ID", { ...o, timeZone: tz }).format(new Date(iso));
const clock = (iso: string, tz: string) => `${at(iso, tz, { timeStyle: "short" })} ${zoneLabel(tz)}`;

function Card({ id, name, note, children }: { id: string; name: string; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`h-${id}`} className={card}>
      <div className="grid gap-1">
        <h2 id={`h-${id}`} className="m-0 text-[1.25rem] font-semibold">{name}</h2>
        {note && <p className={quiet}>{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Visit({ v, pay, token, write, today, last }: { v: PageAppointment; pay?: PagePayment; token: string; write: boolean; today: string; last: string }) {
  return (
    <li className="grid gap-3">
      <div className="grid gap-1">
        <p className="m-0 text-[1.125rem] font-semibold">{at(v.starts_at, v.timezone, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
        <p className="m-0 text-[1.125rem] font-semibold tabular-nums text-tint-ink">{clock(v.starts_at, v.timezone)}</p>
        <p className="m-0">{v.service}</p>
        <p className={quiet}>{v.branch}{v.address ? `, ${v.address}` : ""}</p>
        {v.map_url && <a href={v.map_url} rel="noopener noreferrer" target="_blank" className="inline-flex min-h-[var(--target)] items-center gap-1.5 justify-self-start text-tint-ink underline-offset-4 hover:underline"><MapPin aria-hidden className="size-4" />Lihat Peta</a>}
        <p className={quiet}>{STATE_TEXT[v.state]}{v.hold_until ? `, jamnya ditahan sampai ${at(v.hold_until, v.timezone, { day: "numeric", month: "long" })}, ${clock(v.hold_until, v.timezone)}` : ""}</p>
      </div>
      {(v.before.text || v.before.days) && (
        <div className="grid gap-1 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">
          <p className="m-0 font-semibold">Sebelum datang{v.before.days ? `, mulai ${v.before.days} hari sebelumnya` : ""}</p>
          {v.before.text && <p className="m-0 whitespace-pre-line leading-relaxed">{v.before.text}</p>}
        </div>
      )}
      {pay?.charge?.state === "paid" ? <p className="m-0">{paidText(pay.charge)}</p> : pay?.due != null && write && v.hold_until && (
        <PayDeposit key={pay.charge?.id ?? "dp"} token={token} p={pay} until={`${at(v.hold_until, v.timezone, { day: "numeric", month: "long" })}, ${clock(v.hold_until, v.timezone)}`} />
      )}
      {v.deposit ? <p className="m-0">{depositText(v.deposit)}</p> : v.can === "late" || v.can === "held" ? <p className="m-0">{CAN_TEXT[v.can](v.limit_hours)}</p> : <p className={quiet}>Bisa diubah atau dibatalkan di sini sampai {v.limit_hours} jam sebelumnya.</p>}
      {write && <VisitActions key={v.id} token={token} visit={v} today={today} last={last} />}
    </li>
  );
}

// Cek Kondisi Online (VF-4): shown while the clinic has it on, or while something she sent stands there.
const WHY = {
  waiting: "Cek Anda sedang ditangani klinik. Jawabannya muncul di sini. Bila makin parah, telepon klinik.",
  week: "Sudah tiga kali dalam seminggu. Hubungi klinik supaya diperiksa langsung.",
} as const;
function OnlineCheck({ o, token, phone, write }: { o: OnlineState; token: string; phone: string | null; write: boolean }) {
  const open = o.why === null && write;
  if (!open && o.why !== "waiting" && o.why !== "week" && o.sent.length === 0) return null;
  return (
    <Card id="cek" name="Cek Kondisi Online" note="Kulit terasa berbeda setelah perawatan? Kirim foto, dokter menjawab.">
      {o.sent.some((x) => x.red && !x.called && x.answers.length === 0) && <PhoneNow phone={phone} sent />}
      {(o.why === "waiting" || o.why === "week") && <p className="m-0">{WHY[o.why]}</p>}
      {open && <details><summary className="min-h-[var(--target)] cursor-pointer content-center font-semibold text-tint-ink">Kirim Cek Baru</summary><div className="pt-3"><OnlineCheckForm key={o.sent[0]?.id ?? "baru"} token={token} phone={phone} hours={o.hours} /></div></details>}
      {o.sent.length > 0 && (
        <ul className={list}>
          {o.sent.map((x) => (
            <li key={x.id} className="grid gap-2">
              <p className="m-0 whitespace-pre-line font-semibold">{x.complaint}</p>
              <p className={quiet}>{[`${at(x.at, x.timezone, { day: "numeric", month: "long" })}, ${clock(x.at, x.timezone)}`, x.photos > 0 && `${x.photos} foto`, x.answers.length === 0 && (x.red && !x.called ? "klinik menelepon Anda" : "menunggu dokter")].filter(Boolean).join(" · ")}</p>
              {x.answers.map((w) => (
                <div key={w.at} className="grid gap-2 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">
                  <p className="m-0 font-semibold">{OUTCOME[w.outcome]}</p>
                  <p className="m-0 whitespace-pre-line">{w.reply}</p>
                  {w.routine && <p className="m-0 whitespace-pre-line"><span className="font-semibold">Rutinitas sekarang: </span>{w.routine}</p>}
                  {w.meeting_url && <p className="m-0"><a href={w.meeting_url} rel="noopener noreferrer" target="_blank" className="inline-flex min-h-[var(--target)] items-center text-tint-ink underline underline-offset-4">Buka Pertemuan Online</a>{w.meeting_at && <span className={`block ${quiet}`}>{at(w.meeting_at, x.timezone, { weekday: "long", day: "numeric", month: "long" })}, {clock(w.meeting_at, x.timezone)}</span>}</p>}
                  <p className={quiet}>{w.by}, {at(w.at, x.timezone, { day: "numeric", month: "long" })}, {clock(w.at, x.timezone)}</p>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Page_({ p, pay, token, online, phone, book }: { p: PatientPageContent; pay: PagePayment[]; token: string; online: OnlineState | null; phone: string | null; book: string | null }) {
  const tz = p.appointments[0]?.timezone ?? "Asia/Jakarta";
  const now = new Date();
  const today = now.toLocaleDateString("en-CA", { timeZone: tz });
  const last = new Date(now.getTime() + 60 * 86_400_000).toLocaleDateString("en-CA", { timeZone: tz }); // the clinic's own horizon answers "no free time" past it
  const soon = new Date(now.getTime() + 14 * 86_400_000).toLocaleDateString("en-CA", { timeZone: tz });
  const pickup = new Date(now.getTime() + 29 * 86_400_000).toLocaleDateString("en-CA", { timeZone: tz });
  const next = p.appointments[0] && new Date(p.appointments[0].starts_at).toLocaleDateString("en-CA", { timeZone: tz });
  // A new patient has nothing (or only a receipt) for the second column yet: the card to write to the clinic stands there then, so a wide screen is not half empty.
  const beside = [p.packages, p.plan, p.routine, p.products, p.again, p.aftercare].some((x) => x.length > 0);
  // Without an appointment the first column ends early: the guide stands there then, unless the second column would have nothing else.
  const guideFirst = p.appointments.length === 0 && [p.packages, p.plan, p.routine, p.products, p.again].some((x) => x.length > 0);
  const guide = p.aftercare.length > 0 && <Card id="panduan" name="Panduan Setelah Perawatan"><Instructions items={p.aftercare.map((x) => ({ ...x, on: dayOf(x.on) }))} /></Card>;
  const write = (
    <Card id="pesan" name="Tulis ke Klinik" note="Dijawab pada jam buka klinik.">
      {p.requests.length > 0 && (
        <ul className={list}>
          {p.requests.map((r) => (
            <li key={r.id} className="grid gap-1">
              <p className="m-0 font-semibold">{REQUEST_TEXT[r.kind]}</p>
              {r.items && <p className="m-0">{r.items.map((i) => `${i.quantity} ${i.name}`).join(", ")}. Diambil di {r.branch}{r.wish_on ? `, ${dayOf(r.wish_on)}` : ""}.</p>}
              {r.note && <p className="m-0 whitespace-pre-line">{r.note}</p>}
              <p className={quiet}>{at(r.at, tz, { day: "numeric", month: "long" })} · {r.done ? "Sudah ditangani" : "Menunggu klinik"}</p>
              {r.answer && <p className="m-0 whitespace-pre-line rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3"><span className="font-semibold">Klinik: </span>{r.answer}</p>}
            </li>
          ))}
        </ul>
      )}
      {p.can_write ? <AskForm token={token} /> : <p className="m-0">Klinik sedang tidak menerima pesan lewat halaman ini.</p>}
    </Card>
  );
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="grid min-w-0 gap-6">
        <Card id="janji" name="Jadwal Berikutnya">
          {p.appointments.length === 0 ? (book ? (
            <>
              <p className="m-0">Belum ada jadwal. Pilih waktu yang cocok untuk Anda.</p>
              <a href={book} rel="noreferrer" className={`${buttonVariants()} min-h-[var(--target)] justify-self-start px-6 text-[1rem] font-semibold`}>Buat Janji</a>
            </>
          ) : <p className="m-0">Belum ada jadwal. Tulis ke klinik untuk membuat jadwal.</p>) : (
            <ul className={list}>{p.appointments.map((v) => <Visit key={v.id} v={v} pay={pay.find((x) => x.appointment_id === v.id)} token={token} write={p.can_write} today={today} last={last} />)}</ul>
          )}
        </Card>
        {online && <OnlineCheck o={online} token={token} phone={phone} write={p.can_write} />}
        {p.can_write && p.appointments.length > 0 && (
          <Card id="tanya" name="Pertanyaan Sebelum Datang" note="Supaya tim klinik siap. Jawaban ini hanya dibaca tim yang merawat Anda dan diperiksa lagi saat Anda datang.">
            {p.answers && !p.answers.checked ? (
              <>
                <dl className="m-0 grid gap-2">
                  {[...QUESTIONS.map((q) => ({ kind: q.kind, ask: q.ask })), { kind: "note" as const, ask: "Hal lain" }].filter((q) => p.answers!.answers[q.kind]).map((q) => (
                    <div key={q.kind}><dt className={quiet}>{q.ask}</dt><dd className="m-0">{p.answers!.answers[q.kind]}</dd></div>
                  ))}
                </dl>
                <p className={quiet}>Terkirim {at(p.answers.at, tz, { day: "numeric", month: "long" })}, {clock(p.answers.at, tz)}.</p>
                <details><summary className="min-h-[var(--target)] cursor-pointer content-center font-semibold text-tint-ink">Ubah Jawaban</summary><div className="pt-3"><PrevisitForm key={p.answers.at} token={token} female={p.female} before={p.answers.answers} /></div></details>
              </>
            ) : <PrevisitForm token={token} female={p.female} before={p.answers?.answers ?? null} />}
          </Card>
        )}
        {beside && write}
        {guideFirst && guide}
      </div>
      <div className="grid min-w-0 gap-6">
        {!beside && write}
        {p.packages.length > 0 && (
          <Card id="sesi" name="Sisa Sesi Paket">
            <ul className={list}>{p.packages.map((x, i) => <li key={i} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4"><span className="min-w-0">{x.name}{x.until && <span className={`block ${quiet}`}>Berlaku sampai {dayOf(x.until)}</span>}{x.until && x.until <= soon && <span className="mt-1 inline-block rounded-[var(--radius-field)] bg-[var(--warning-soft)] px-2 py-0.5 text-[0.875rem] font-semibold text-[var(--warning)]">Segera berakhir</span>}</span><strong className="tabular-nums">{x.left} sesi</strong></li>)}</ul>
          </Card>
        )}
        {p.plan.length > 0 && (
          <Card id="rencana" name="Rencana Perawatan" note="Yang disarankan dokter untuk Anda. Tanggalnya perkiraan.">
            <ul className={list}>{p.plan.map((x, i) => (
              <li key={i} className="grid gap-0.5"><span className="font-semibold">{x.name}</span><span className={quiet}>{[`Tahap ${x.stage}`, x.kind === "product" ? `${x.qty} buah` : `${x.done} dari ${x.qty} kali selesai`, x.from && `mulai sekitar ${dayOf(x.from)}`].filter(Boolean).join(" · ")}</span></li>
            ))}</ul>
          </Card>
        )}
        {p.routine.length > 0 && (
          <Card id="rutinitas" name="Rutinitas di Rumah" note="Hentikan dan tulis ke klinik bila kulit terasa perih, bengkak atau timbul ruam.">
            {PARTS.map(({ key, label }) => ({ key, label, lines: p.routine.filter((l) => l[key]) })).filter((x) => x.lines.length > 0).map(({ key, label, lines }) => (
              <section key={key} aria-labelledby={`rutinitas-${key}`} className="grid gap-2">
                <h3 id={`rutinitas-${key}`} className="m-0 text-[1rem] font-semibold">{label}</h3>
                <ol className="m-0 grid grid-cols-[minmax(0,1fr)] gap-3 pl-5">{lines.map((l, i) => (
                  <li key={i}><span className="font-semibold">{l.name}</span><span className="block whitespace-pre-line">{l.use}</span><span className={`block ${quiet}`}>{lineNotes(l, today, next).join(" · ")}</span></li>
                ))}</ol>
              </section>
            ))}
          </Card>
        )}
        {p.products.length > 0 && (
          <Card id="produk" name="Produk dari Klinik" note="Obat dan produk yang Anda terima dari klinik.">
            <ul className={list}>{p.products.map((x, i) => (
              <li key={i} className="grid gap-1">
                <h3 className="m-0 text-[1rem] font-semibold">{x.name}</h3>
                {x.external && <p className="m-0 font-semibold text-[var(--warning)]">OBAT LUAR, TIDAK UNTUK DIMINUM</p>}
                <p className="m-0 whitespace-pre-line">{x.use ?? "Pakai sesuai penjelasan klinik."}</p>
                <p className={quiet}>{[x.until && `Pakai sebelum ${dayOf(x.until)}`, x.storage && STORE_LABEL[x.storage], `diterima ${dayOf(x.on)}`].filter(Boolean).join(" · ")}</p>
              </li>
            ))}</ul>
          </Card>
        )}
        {p.again.length > 0 && (
          <Card id="lagi" name="Minta Produk Lagi" note="Produk hampir habis? Klinik menyiapkannya, Anda mengambil dan membayarnya di klinik.">
            {p.requests.some((r) => r.kind === "produk" && !r.done) ? <p className="m-0">Permintaan produk Anda sudah terkirim. Tunggu jawaban klinik sebelum datang mengambilnya.</p>
              : <ProductsAgain key={p.requests.find((r) => r.kind === "produk")?.id ?? "baru"} token={token} branches={p.again} today={today} last={pickup} />}
          </Card>
        )}
        {!guideFirst && guide}
        {p.receipts.length > 0 && (
          <Card id="struk" name="Struk">
            <ul className={list}>{p.receipts.map((r) => (
              <li key={r.id}><details>
                <summary className="min-h-[var(--target)] cursor-pointer content-center"><span className="font-semibold tabular-nums">{rp(r.total)}</span> · {at(r.at, r.timezone, { dateStyle: "medium" })}{r.void && <strong className="text-[var(--danger)]"> · Dibatalkan</strong>}{isSimulatedBody(r.body) && <strong className="text-[var(--warning)]"> · Simulasi, uangnya belum diterima</strong>}</summary>
                <p className={quiet}>{r.number} · {r.branch}</p>
                <pre className="m-0 mt-2 overflow-x-auto whitespace-pre-wrap rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3 font-mono text-[0.875rem]">{patientReceipt(r).join("\n")}</pre>
              </details></li>
            ))}</ul>
          </Card>
        )}
        <LeavePage token={token} />
      </div>
    </div>
  );
}

/** The text of a receipt for the patient. A cancelled or a simulated payment is no proof, and a simulated one says that no money came in. */
const patientReceipt = (r: { body: string; void: boolean }) => {
  const simulated = isSimulatedBody(r.body);
  return [...receiptLines(r.body, r.void || simulated), ...simulatedLines({ is_simulated: simulated })];
};

async function Content({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const session = (await cookies()).get(sessionCookie(token))?.value ?? null;
  const p = await aftercarePage(await appPool(), token, session);
  if (p.state === "not_found") return <EdgePage title="Halaman Pasien">Tautan ini tidak dikenali. Buka kembali tautan dari klinik, atau minta tautan baru.</EdgePage>;
  const logo = await siteLogo(await appPool(), p.site_slug);
  if (p.state === "ended") return <EdgePage title={p.clinic_name} accent={p.accent} logo={logo}>Tautan ini sudah tidak berlaku. Pakai tautan terbaru dari klinik, atau minta yang baru.</EdgePage>;
  if (p.state === "link_expired") return <EdgePage title={p.clinic_name} accent={p.accent} logo={logo}>Tautan ini sudah kedaluwarsa. Minta tautan baru ke klinik.</EdgePage>;
  const accent = p.accent && /^#[0-9A-Fa-f]{6}$/.test(p.accent) ? ({ "--tint": readableAccent(p.accent).accent } as CSSProperties) : undefined;
  const wa = waNumber(p.contact);
  const page = p.state === "verified" ? p.page : undefined;
  const book = page && page.appointments.length === 0 ? await openBooking(await appPool(), p.site_slug) : null;
  // the DP part never closes the page: without it the visit says to ask the clinic
  const pay = page && session ? await payments(await appPool(), { token, session }).catch((e) => { logFailure("patient_page: payments", e); return []; }) : [];
  const online = page ? await onlineState(await appPool(), { token, session }) : null;
  return (
    <main className={shell} style={accent} data-patient="">
      <div className={page ? panel.replace("max-w-[640px]", "max-w-[640px] min-[1000px]:max-w-[1080px]") : panel}>
        <header className="grid gap-1">
          <ClinicLine name={p.clinic_name} branch={p.branch_name} logo={logo} />
          <h1 className={title}>{page ? `Halo, ${page.name}` : p.state === "verified" ? "Panduan Perawatan Anda" : "Halaman Anda di Klinik"}</h1>
          {p.state === "verified" && !page && p.visit_date && <p className="m-0 text-[var(--label-2)]">Kunjungan {dayOf(p.visit_date)}</p>}
          {p.state !== "verified" && <p className="m-0 text-[var(--label-2)]">Jadwal, sisa sesi, panduan perawatan, dan struk Anda.</p>}
        </header>
        {page ? <Page_ p={page} pay={pay} token={token} online={online} phone={p.contact ?? null} book={book} /> : p.state === "verified" ? (
          <section className={card}>{p.items?.length ? <Instructions items={p.items} /> : <p className="m-0">Belum ada panduan perawatan.</p>}</section>
        ) : p.state === "otp_locked" ? (
          <p role="alert" className={warning}>{warningIcon}Terlalu banyak percobaan. Coba lagi dalam 15 menit atau hubungi klinik.</p>
        ) : (
          <section className="rounded-[var(--radius-group)] bg-[var(--surface)] p-[min(1rem,4.5vw)]">
            <OtpFlow token={token} initial={p.state === "otp_sent" ? "code" : "send"} maskedPhone={p.masked_phone} by={p.code_by} canSend={p.can_send} />
          </section>
        )}
        {wa ? <a href={`https://wa.me/${wa}`} rel="noopener noreferrer" target="_blank" className="inline-flex min-h-[var(--target)] items-center gap-2 justify-self-start text-tint-ink underline-offset-4 hover:underline"><MessageCircle aria-hidden className="size-4" />Hubungi klinik lewat WhatsApp</a>
          : <p className={quiet}>Ada yang mendesak? Hubungi klinik langsung.</p>}
      </div>
    </main>
  );
}

export default function Page({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<main className={shell} aria-busy="true"><div className={panel}><div className="h-8 w-2/3 rounded-[var(--radius-field)] bg-[var(--surface-2)]" /><div className="h-40 rounded-[var(--radius-group)] bg-[var(--surface-2)]" /></div></main>}>
      <Content params={params} />
    </Suspense>
  );
}
