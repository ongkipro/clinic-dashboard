// Privasi & Persetujuan (UX-30 ▸ Privasi, 19:211, PR-92, T-039): segments Persetujuan · Pemroses ·
// Kebocoran. Persetujuan: the consent texts and their versions (Terbitkan Versi Baru), the ledger counts
// and the latest consent events (→ the patient's consents). Pemroses: the processor register. Kebocoran:
// the breach register with the awareness time, the 3×24 h deadline ("Batas 3×24 jam: {sisa waktu}") and
// the notices with their evidence files. The privacy officers only; others get the permission state.
import { Download } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { type DataColumn, DataTable } from "../../../components/templates/data-table";
import { FormSection } from "../../../components/templates/form-page";
import { PersonCell } from "../../../components/templates/person";
import { PageTitle, RowList } from "../../../components/templates/templates";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { EmptyState, LoadingList, PermissionState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { RenderedContext } from "../../../modules/org/context/context";
import { minutesLeft, type Overview } from "../../../modules/privacy/privacy";
import { loadPrivasi } from "./data";
import { BreachStep, ProcessorActive, ProcessorForm, PublishText, RecordBreach } from "./forms";
import { at, BREACH_STATE, CHANNEL, PURPOSE, RECIPIENT, ROLE, type Section, timeLeft } from "./labels";
import { Segments } from "./permintaan/view";

export const metadata: Metadata = { title: "Privasi & Persetujuan" };
const RECENT = 50; // privacy_overview gives no more
type Q = { bagian?: string };
const TITLE = "Privasi & Persetujuan";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const sub = "block text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]";
const FIRST = 15; // rows of the consent log before the rest waits behind a button
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

type Consent = Overview["recent"][number];
type Row = Overview["processors"][number];

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">{children}</main>;
}
const consentState = (e: Consent) => (e.state === "active" ? <StatusBadge tone="success">Aktif</StatusBadge> : <StatusBadge tone="neutral">Ditarik</StatusBadge>);
const CONSENTS: [DataColumn<Consent>, ...DataColumn<Consent>[]] = [
  {
    id: "pasien", label: "Pasien",
    cell: (e) => <PersonCell name={e.patientName} href={`/pasien/${e.patientId}?bagian=persetujuan`} detail={e.patientMrn} />,
  },
  { id: "jenis", label: "Persetujuan", cell: (e) => <>{PURPOSE[e.purpose] ?? "Lainnya"}<span className={sub}>Teks versi {e.textVersion}</span></> },
  { id: "disetujui", label: "Disetujui", cell: (e) => <>{at(e.grantedAt)} WIB<span className={sub}>{CHANNEL[e.grantChannel] ?? "lainnya"}</span></> },
  { id: "status", label: "Status", cell: (e) => <>{consentState(e)}{e.withdrawnAt && <span className={sub}>{at(e.withdrawnAt)} WIB, {CHANNEL[e.withdrawChannel ?? ""] ?? "lainnya"}</span>}</> },
];

const processors = (ctx: RenderedContext): [DataColumn<Row>, ...DataColumn<Row>[]] => [
  { id: "nama", label: "Pemroses", cell: (x) => <>{x.name}<span className={sub}>{ROLE[x.role]}</span></> },
  { id: "layanan", label: "Layanan", cell: (x) => <>{x.service}<span className={sub}>Data: {x.dataCategories}</span></> },
  { id: "lokasi", label: "Lokasi", cell: (x) => <>{x.location}{x.crossBorder && <span className={sub}>Ke luar negeri: {x.transferBasis}</span>}<span className={sub}>Perjanjian: {x.agreementRef ?? "belum dicatat"}</span></> },
  { id: "status", label: "Status", cell: (x) => <StatusBadge tone={x.active ? "success" : "locked"}>{x.active ? "Aktif" : "Nonaktif"}</StatusBadge> },
  {
    id: "tindakan", label: "Tindakan",
    cell: (x) => <div className="flex min-w-0 flex-wrap items-start gap-1 @min-[48em]:flex-nowrap"><ProcessorForm ctx={ctx} p={x} /><ProcessorActive ctx={ctx} id={x.id} active={x.active} label={x.name} /></div>,
  },
];

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadPrivasi();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState title={TITLE} object="register privasi" roles={["owner", "admin_pusat"]} duty="Pelindungan data" role={p.role} />;
  const section: Section = q.bagian === "pemroses" || q.bagian === "kebocoran" ? q.bagian : "persetujuan";
  const { o, ctx } = p;
  const purposes = [...new Set(o.texts.map((t) => t.purpose))];
  const latest = Object.fromEntries(purposes.map((x) => [x, Math.max(...o.texts.filter((t) => t.purpose === x).map((t) => t.version))]));
  // What still waits stands first, the least time left on top, and that one carries the filled button; the rest follow as recorded.
  const waiting = o.breaches.filter((b) => b.state === "open" || b.state === "assessed").sort((x, y) => x.deadlineAt.getTime() - y.deadlineAt.getTime());
  const breaches = [...waiting, ...o.breaches.filter((b) => !waiting.includes(b))];
  return (
    <>
      <PageTitle title={TITLE} subtitle="Teks persetujuan pasien, pihak yang mengolah data, dan catatan kebocoran." actionSlot={section === "persetujuan" ? <PublishText ctx={ctx} latest={latest} facts={p.facts} /> : section === "pemroses" ? <ProcessorForm ctx={ctx} /> : <RecordBreach ctx={ctx} />} />
      <Segments active={section} role={ctx.r} body="fill">
      {section === "persetujuan" && (
        // the log has four columns with dates: it takes the larger share
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <FormSection stacked title="Teks persetujuan" description="Teks yang dibaca dan disetujui pasien.">
            {purposes.length === 0 ? <EmptyState message="Belum ada teks persetujuan yang diterbitkan." /> : (
              <RowList label="Teks persetujuan">
                {purposes.map((purpose) => {
                  const versions = o.texts.filter((t) => t.purpose === purpose);
                  const c = o.counts.find((x) => x.purpose === purpose);
                  return (
                    <li key={purpose} className="grid min-w-0 gap-2 px-[16px] py-4">
                      <div className="grid min-w-0 gap-0.5">
                        <h3 className="m-0 text-sm font-medium">{PURPOSE[purpose] ?? "Lainnya"}</h3>
                        <p className={muted}>Versi {versions[0].version}, berlaku sejak {at(versions[0].effectiveFrom)} WIB · {c ? `${c.active} pasien setuju, ${c.withdrawn} kali ditarik` : "belum ada persetujuan"}</p>
                      </div>
                      <Disclosure summary="Baca teksnya"><p className="m-0 max-w-[70ch] whitespace-pre-wrap pt-1 text-sm [overflow-wrap:anywhere]">{versions[0].body}</p></Disclosure>
                      {versions.length > 1 && (
                        <Disclosure summary="Versi sebelumnya" count={versions.length - 1}>
                          <ul className="m-0 grid list-none gap-3 p-0 pt-1">
                            {versions.slice(1).map((v) => <li key={v.id} className="grid max-w-[70ch] gap-1"><span className={muted}>Versi {v.version}, sejak {at(v.effectiveFrom)} WIB</span><span className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{v.body}</span></li>)}
                          </ul>
                        </Disclosure>
                      )}
                    </li>
                  );
                })}
              </RowList>
            )}
          </FormSection>
          <FormSection stacked title="Catatan persetujuan terbaru" description={o.recent.length >= RECENT ? `${RECENT} catatan terbaru. Yang lebih lama ada di halaman tiap pasien.` : `${o.recent.length} catatan. Buka nama pasien untuk membaca atau menarik persetujuannya.`}>
            {o.recent.length === 0 ? <EmptyState message="Belum ada persetujuan tercatat." />
              : <DataTable caption="Catatan persetujuan terbaru" columns={CONSENTS} rows={o.recent.slice(0, FIRST)} rowKey={(e) => e.id} from="32em" />}
            {o.recent.length > FIRST && (
              <Disclosure summary={`Tampilkan ${o.recent.length - FIRST} catatan sebelumnya`}>
                <DataTable caption="Catatan persetujuan sebelumnya" columns={CONSENTS} rows={o.recent.slice(FIRST)} rowKey={(e) => e.id} from="32em" />
              </Disclosure>
            )}
          </FormSection>
        </div>
      )}

      {section === "pemroses" && (
        <FormSection stacked title="Register pemroses" description="Pihak luar yang mengolah data pasien untuk klinik.">
          {o.processors.length === 0 ? <EmptyState message="Belum ada pemroses tercatat." />
            : <DataTable caption="Register pemroses" columns={processors(ctx)} rows={o.processors} rowKey={(x) => x.id} />}
        </FormSection>
      )}

      {section === "kebocoran" && (
        <FormSection stacked title="Register kebocoran" description="Setiap kebocoran dinilai dan diberitahukan dalam 3×24 jam sejak diketahui.">
          {o.breaches.length === 0 ? <EmptyState message="Belum ada kebocoran tercatat." /> : (
            <RowList label="Register kebocoran">
              {breaches.map((b) => {
                const left = minutesLeft(b, o.now);
                const pending = b.state === "open" || b.state === "assessed";
                const label = `kebocoran ${at(b.awareAt)}`;
                return (
                  <li key={b.id} className="@container min-w-0 px-[16px] py-4">
                    <div className="grid min-w-0 gap-x-8 gap-y-3 @min-[40rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                      <div className="grid min-w-0 content-start gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <h3 className="m-0 text-sm font-medium">Diketahui {at(b.awareAt)} WIB</h3>
                          <StatusBadge tone={BREACH_STATE[b.state].tone}>{BREACH_STATE[b.state].label}</StatusBadge>
                          {pending && <StatusBadge tone={left < 0 ? "danger" : left < 24 * 60 ? "warning" : "neutral"}>{timeLeft(left)}</StatusBadge>}
                        </div>
                        <p className={muted}>Batas 3×24 jam: {at(b.deadlineAt)} WIB</p>
                        <p className="m-0 max-w-[70ch] whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{b.description}</p>
                        <p className={muted}>Data yang bocor: {b.dataCategories}{b.affectedCount !== null ? ` · perkiraan ${b.affectedCount} pasien terdampak` : ""}</p>
                        {b.assessment && <p className={muted}>Hasil penilaian: {b.assessment}</p>}
                        {b.notNotifiableReason && <p className={muted}>Tidak wajib diberitahukan: {b.notNotifiableReason}</p>}
                      </div>
                      {/* what was sent and the next step: beside the facts where there is room */}
                      <div className="grid min-w-0 content-start gap-3">
                        <div className="grid min-w-0 content-start gap-1">
                          <h4 className="m-0 text-sm font-medium">Bukti pemberitahuan ({b.notices.length})</h4>
                          {b.notices.length === 0 ? <p className={muted}>{b.state === "assessed" ? "Belum ada pemberitahuan. Tambahkan dulu sebelum menandai diberitahukan." : "Belum ada pemberitahuan."}</p> : (
                            <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
                              {b.notices.map((n) => (
                                <li key={n.id} className="grid min-w-0 gap-0.5 text-sm">
                                  <span className="[overflow-wrap:anywhere]"><strong className="font-medium">{RECIPIENT[n.recipientKind]}</strong> · {n.recipient} · {n.channel} · {at(n.sentAt)} WIB</span>
                                  <span className={muted}>{n.contentSummary}</span>
                                  <Button asChild variant="outline" size="sm" className="justify-self-start"><a className="no-underline [overflow-wrap:anywhere]" href={`/privasi/bukti/${n.id}`}><Download aria-hidden="true" />Unduh {n.fileName} ({kb(n.sizeBytes)})</a></Button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div className="flex min-w-0 flex-wrap items-start gap-2">
                          <BreachStep ctx={ctx} id={b.id} state={b.state} label={label} notices={b.notices.length} urgent={b === waiting[0]} />
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </RowList>
          )}
        </FormSection>
      )}
      </Segments>
    </>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <Shell>
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList label="Memuat register privasi" /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Shell>
  );
}
