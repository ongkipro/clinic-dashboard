// Kirim Laporan Terjadwal page (19 §2.13, UX-38 ▸ Jadwal, PR-80 / SET-37; Owner only).
import type { Metadata } from "next";
import { CalendarClock } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormColumns, FormRow, FormSection } from "../../../../components/templates/form-page";
import { ListPage } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { digestSending } from "../../../../lib/sending";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { BACK } from "../notes";
import { loadTerjadwalIn } from "./data";

export const metadata: Metadata = { title: "Kirim Laporan Terjadwal — Clinic Dashboard" };
const TITLE = "Kirim Laporan Terjadwal";

const RECIPIENT_LABELS: Record<string, string> = {
  owner: "Owner",
  admin_pusat: "Admin Pusat",
  finance: "Keuangan",
  manager: "Manajer Cabang",
};
// the clinic's primary zone as staff say it; times in the house style ("20.30")
const ZONE_LABEL: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
const time = (hhmm: string) => hhmm.replace(":", ".");

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const ctx = rc.kind === "ok" ? rc.active.context : null;
  if (!ctx || ctx.actingRole !== "owner") {
    return (
      <ListPage
        as="section"
        title={TITLE}
        state={{ kind: "permission", object: "kirim laporan terjadwal", page: "/laporan/terjadwal" }}
      />
    );
  }

  let data;
  try {
    data = await withTenantContext(await appPool(), ctx, (db) => loadTerjadwalIn(db));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") {
      return (
        <ListPage
          as="section"
          title={TITLE}
          state={{ kind: "permission", object: "kirim laporan terjadwal", page: "/laporan/terjadwal", role: ctx.actingRole }}
        />
      );
    }
    throw e;
  }

  const activeOpt = data.optIn.kind === "in" ? data.optIn : null;
  const sending = digestSending();
  const zone = ZONE_LABEL[data.zone] ?? data.zone;
  // F1-10 / R2 069: plain copy, one state (the badge and one sentence) and one button; the send history has no reader yet (digest_runs
  // has no app grant: an R3 definer), so it is not shown at all
  const note = activeOpt
    ? sending ? "Dikirim lewat email setiap hari." : "Jadwal ini tersimpan, tetapi ringkasan belum bisa dikirim. Belum ada ringkasan yang dikirim."
    : sending ? "Pilih jam dan penerimanya untuk mulai menerima ringkasan lewat email." : "Ringkasan lewat email belum bisa dikirim. Jam dan penerimanya sudah bisa dipilih dari sekarang.";
  const jadwal = { href: "/pengaturan/laporan", icon: <CalendarClock aria-hidden="true" /> };
  const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
  const facts = activeOpt
    ? [["Jam", `${time(activeOpt.at)} ${zone}`], ["Penerima", activeOpt.recipients.map((r) => RECIPIENT_LABELS[r] ?? r).join(", ")], ["Cakupan", `${data.branchCount} cabang`]] : [];
  return (
    <ListPage as="section" title={TITLE} back={BACK} subtitle="Ringkasan klinik yang dikirim lewat email setiap hari." state={{ kind: "rows" }}
      primaryAction={activeOpt ? undefined : { ...jadwal, label: "Atur Jadwal" }} secondary={activeOpt ? [{ ...jadwal, label: "Ubah Jadwal" }] : []}>
      <FormColumns side={(
        <FormSection title="Isi ringkasan" stacked>
            <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">
            {["Uang masuk dan layanan selesai per cabang", ...data.exceptionLabels].map((lbl) => (
              <li key={lbl}>{lbl}</li>
            ))}
          </ul>
        </FormSection>
      )}>
      <FormSection title="Ringkasan harian" description="Tanpa nama pasien atau isi klinis.">
        <FormRow label="Status">
          <div className="grid min-w-0 justify-items-start gap-1.5">
            <StatusBadge tone={!activeOpt ? "neutral" : sending ? "success" : "warning"}>
              {!activeOpt ? "Nonaktif" : sending ? "Aktif" : "Belum berlaku"}
            </StatusBadge>
            <p className={muted}>{note}</p>
          </div>
        </FormRow>
        {facts.map(([k, v]) => <FormRow key={k} label={k}><p className="m-0 text-sm tabular-nums [overflow-wrap:anywhere]">{v}</p></FormRow>)}
      </FormSection>
      </FormColumns>
    </ListPage>
  );
}

export default function LaporanTerjadwalPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} back={BACK} state={{ kind: "loading" }} />}>
        <Body />
      </Suspense>
    </main>
  );
}
