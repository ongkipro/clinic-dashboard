// Jadwalkan Kontrol (rulebook 25, 0258): the free controls that come with the services a patient bought, the days left, and planning or moving one. It plans the
// right to a free control; the appointment itself is made in Janji Baru, which each planned day leads to.
import type { Metadata } from "next";
import { CalendarPlus, UserSearch } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PatientPick } from "../../../../../components/patients/patient-pick";
import { FormColumns, FormGuide, FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { CARD_PAIRS } from "../../../../../components/templates/tiers";
import { Button } from "../../../../../components/ui/button";
import { BlockedState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { controlLines } from "../../../../../modules/cashier/consultation/consultation";
import { renderedContext } from "../../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { day } from "../../../ruang/record-text";
import type { Role } from "../../../../../auth/policy";
import { WRITERS } from "../../data";
import { MoveForm, PlanForm } from "./forms";
import { CONTROL_ROLES } from "../labels";

export const metadata: Metadata = { title: "Kontrol Gratis" };
const TITLE = "Kontrol Gratis";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE = { scheduled: ["warning", "Tanggal ditetapkan"], used: ["success", "Terpakai"], cancelled: ["neutral", "Dibatalkan"] } as const;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { pasien } = await searchParams;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || !CONTROL_ROLES.includes(c.actingRole)) return <PermissionState title={TITLE} object="kontrol gratis" roles={CONTROL_ROLES as Role[]} role={c?.actingRole} />;
  const head = <PageTitle title={TITLE} subtitle="Kontrol gratis dari layanan yang sudah dibeli pasien." back={{ label: "Jadwal", href: "/jadwal" }} />;
  if (typeof pasien !== "string") return (
    <>
      {head}
      <FormColumns side={<FormGuide title="Aturan kontrol gratis" items={[
        "Ada bila layanannya memberi kontrol, atau dokter penanggung jawab sudah mengisi hari kontrol di layanan itu.",
        "Untuk paket, kontrolnya muncul setelah sesinya dikerjakan.",
        "Tanggal kontrol dipilih di sini, jamnya lewat Buat Janji. Satu kontrol dipakai satu kali.",
      ]} />}>
        <FormSection stacked title="Pasien"><PatientPick href="/jadwal/kontrol/gratis" /></FormSection>
      </FormColumns>
    </>
  );
  if (!UUID.test(pasien)) notFound();
  const d = await withTenantContext(await appPool(), c, (db) => controlLines(db, pasien)).catch((e) => {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") return null;
    throw e;
  });
  if (!d) notFound();
  const ctx = renderedContext(c);
  const books = WRITERS.includes(c.actingRole);
  return (
    <>
      <PageTitle avatar title={d.patient.name} subtitle={`${d.patient.mrn} · Kontrol gratis`} back={{ label: TITLE, href: "/jadwal/kontrol/gratis" }} secondary={[{ label: "Ganti Pasien", href: "/jadwal/kontrol/gratis", icon: <UserSearch /> }]} />
      <div data-slot="card-pairs" className={CARD_PAIRS}>
        {d.lines.length === 0 && <BlockedState reason="Belum ada layanan dengan kontrol gratis" unblock="Kontrol gratis ada bila layanannya memberi kontrol, atau dokter penanggung jawab sudah mengisi hari kontrol di layanan itu. Untuk paket, kontrolnya muncul setelah sesinya dikerjakan" />}
        {d.lines.map((l) => {
          const over = l.until < d.today;
          const planned = new Set(l.controls.filter((x) => x.state !== "cancelled").map((x) => x.control_date));
          const suggested = l.moments.filter((m) => m >= d.today && !planned.has(m));
          return (
            <FormSection key={l.line_id} stacked title={l.item} description={[`Dibeli ${day(l.bought_on)} di ${l.branch_name}`, l.number, `${l.allowed} kontrol sampai ${day(l.until)}`].filter(Boolean).join(" · ")}>
              {l.controls.length > 0 && (
                <ul aria-label={`Kontrol ${l.item}`} className="m-0 grid min-w-0 list-none divide-y divide-border rounded-md border border-border p-0">
                  {l.controls.map((x) => (
                    <li key={x.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm">
                      <span className="tabular min-w-0 flex-[1_1_12rem]">{day(x.control_date)}<span className="text-muted-foreground">{x.state === "scheduled" ? ` · berlaku sampai ${day(x.valid_until)}` : ""}</span></span>
                      <StatusBadge tone={x.state === "scheduled" && x.valid_until < d.today ? "neutral" : STATE[x.state][0]}>{x.moved ? "Dipindah" : x.state === "scheduled" && x.valid_until < d.today ? "Tidak dipakai" : STATE[x.state][1]}</StatusBadge>
                      {x.state === "scheduled" && x.valid_until >= d.today && l.here && (
                        <span className="flex min-w-0 flex-wrap gap-2">
                          {books && <Button asChild variant="outline"><Link href={`/jadwal/baru?cabang=${l.branch_id}&tanggal=${x.control_date < d.today ? d.today : x.control_date}&pasien=${d.patient.id}`} prefetch={false} className="no-underline"><CalendarPlus aria-hidden="true" />Buat Janji</Link></Button>}
                          {!over && <MoveForm ctx={ctx} id={x.id} name={`${l.item} ${day(x.control_date)}`} today={d.today} until={l.until} days={d.days} />}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {!l.here ? <p className="m-0 text-sm text-muted-foreground">{`Kontrol dari layanan ini diatur di ${l.branch_name}.`}</p>
                : over ? <p className="m-0 text-sm text-muted-foreground">Masa kontrol gratis sudah lewat.</p>
                : l.left <= 0 ? <p className="m-0 text-sm text-muted-foreground">{books && l.controls.some((x) => x.state === "scheduled" && x.valid_until >= d.today) ? "Semua kontrol gratis sudah punya tanggal. Jamnya dipilih lewat Buat Janji." : "Semua kontrol gratis sudah punya tanggal."}</p>
                : <PlanForm ctx={ctx} line={l.line_id} name={l.item} left={l.left} today={d.today} until={l.until} days={d.days} suggested={suggested.map(day)} />}
            </FormSection>
          );
        })}
      </div>
    </>
  );
}

export default function KontrolGratisPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={3} label="Memuat kontrol gratis" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
