// Laporkan Keluhan from a chat message, a low survey score, or for a patient without a visit today (PLAN 22, PR-43, UX-28). Patient and branch
// come from where the complaint starts and are shown, not typed again. A complaint from today's visit stays on /keluhan/baru.
import type { Metadata } from "next";
import { cn } from "cn";
import { UserSearch } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { PatientPick } from "../../../../components/patients/patient-pick";
import { FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { FLAGGERS, when } from "../labels";
import { loadLapor } from "./data";
import { LaporForm } from "./form";

export const metadata: Metadata = { title: "Laporkan Keluhan" };
const TITLE = "Laporkan Keluhan";
const OUT = cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline");
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const FROM = { pesan: "Pesan WhatsApp pasien", survei: "Survei dengan skor rendah", pasien: "Laporan staf" } as const;

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const d = await loadLapor({ pesan: one(sp.pesan), survei: one(sp.survei), pasien: one(sp.pasien) });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="keluhan" roles={[...FLAGGERS] as Role[]} role={d.role} />;
  // the manager takes and raises Layanan only (DEC-066)
  const kinds: ("klinis" | "layanan")[] = d.role === "manager" ? ["layanan"] : ["klinis", "layanan"];
  return (
    <>
      <PageTitle title={TITLE} back={d.back} subtitle="Laporan diteruskan ke tim yang menangani." />
      <FormSection stacked title="Pasien" description={!d.patient && d.from === "pasien" ? "Untuk pasien yang tidak datang hari ini, misalnya yang menelepon." : undefined}
        action={d.patient && d.from === "pasien" && <Link href="/keluhan/lapor" className={OUT}><UserSearch aria-hidden="true" />Ganti Pasien</Link>}>
        {d.patient ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-8 gap-y-3">
            <PersonCell name={d.patient.name} detail={d.patient.mrn} />
            <dl className="m-0 flex min-w-0 flex-wrap gap-x-8 gap-y-3 text-sm">
              {d.branch && <div className="grid min-w-0"><dt className="text-xs text-muted-foreground">Cabang</dt><dd className="m-0 [overflow-wrap:anywhere]">{d.branch.name}</dd></div>}
              <div className="grid min-w-0"><dt className="text-xs text-muted-foreground">Asal</dt><dd className="m-0 [overflow-wrap:anywhere]">{d.when ? `${FROM[d.from]}, ${when(d.when, d.tz)}` : FROM[d.from]}</dd></div>
            </dl>
          </div>
        ) : d.from === "pasien" ? <PatientPick href="/keluhan/lapor" /> : null}
        {d.stop && <><BlockedState reason={d.stop.reason} unblock={d.stop.unblock} /><Link href={d.stop.href} className={OUT}>{d.stop.label}</Link></>}
      </FormSection>
      {d.patient && !d.stop && (
        <LaporForm key={`${d.from}${d.source}${d.patient.id}`} ctx={d.ctx} from={d.from} source={d.source} patient={d.patient.id} branches={d.branches} visits={d.visits} here={d.ctx.b || null} kinds={kinds} targets={d.targets} back={d.back} />
      )}
    </>
  );
}

export default function LaporPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Keluhan", href: "/keluhan" }} /><LoadingList rows={3} label="Memuat keluhan" /></>}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
