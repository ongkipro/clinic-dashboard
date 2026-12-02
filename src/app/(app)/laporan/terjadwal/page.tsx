// Kirim Laporan Terjadwal page (19 §2.13, UX-38 ▸ Jadwal, PR-80 / SET-37; Owner only).
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { loadTerjadwalIn } from "./data";

export const metadata: Metadata = { title: "Kirim Laporan Terjadwal — Clinic Dashboard" };
const TITLE = "Kirim Laporan Terjadwal";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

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
        state={{ kind: "permission", object: "kirim laporan terjadwal" }}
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
          state={{ kind: "permission", object: "kirim laporan terjadwal" }}
        />
      );
    }
    throw e;
  }

  const activeOpt = data.optIn.kind === "in" ? data.optIn : null;
  const zone = ZONE_LABEL[data.zone] ?? data.zone;
  // F1-10 / R2 069: plain copy — no setting codes, no requirement ids, no worker notes; one status line with a badge instead of status-word
  // KPI tiles; the send history has no reader yet (digest_runs has no app grant: an R3 definer), so it is not shown at all
  return (
    <ListPage as="section" title={TITLE} state={{ kind: "rows" }}>
      <section aria-labelledby="h-jadwal" className={panel}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h2 id="h-jadwal" className="m-0 text-base font-semibold text-foreground">
            Ringkasan harian
          </h2>
          <StatusBadge tone={activeOpt ? "success" : "neutral"}>
            {activeOpt ? `Aktif · ${time(activeOpt.at)} ${zone}` : "Nonaktif"}
          </StatusBadge>
        </div>
        {data.optIn.kind === "in" ? (
          <dl className="m-0 grid min-w-0 gap-1.5">
            <div className="flex min-w-0 flex-wrap justify-between gap-x-3">
              <dt className="text-[var(--label-2)]">Jam pengiriman</dt>
              <dd className="m-0 font-medium tabular-nums">{`${time(data.optIn.at)} ${zone}`}</dd>
            </div>
            <div className="flex min-w-0 flex-wrap justify-between gap-x-3">
              <dt className="text-[var(--label-2)]">Peran penerima</dt>
              <dd className="m-0 font-medium">
                {data.optIn.recipients.map((r) => RECIPIENT_LABELS[r] ?? r).join(", ")}
              </dd>
            </div>
            <div className="flex min-w-0 flex-wrap justify-between gap-x-3">
              <dt className="text-[var(--label-2)]">Cakupan</dt>
              <dd className="m-0 font-medium tabular-nums">{`${data.branchCount} cabang`}</dd>
            </div>
          </dl>
        ) : (
          <p className={muted}>
            {`Ringkasan harian belum diaktifkan. Aktifkan dan pilih jam (17.00–23.00 ${zone}) serta peran penerima di Pengaturan › Laporan.`}
          </p>
        )}
        <Link
          href="/pengaturan/laporan"
          className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)]"
        >
          Ubah jadwal di Pengaturan › Laporan
        </Link>
      </section>

      <section aria-labelledby="h-isi-ringkasan" className={panel}>
        <h2 id="h-isi-ringkasan" className="m-0 text-base font-semibold text-foreground">
          Isi ringkasan
        </h2>
        <p className={muted}>
          Uang masuk dan layanan selesai per cabang, serta hitungan berikut, tanpa nama pasien atau isi klinis:
        </p>
        <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">
          {data.exceptionLabels.map((lbl) => (
            <li key={lbl}>{lbl}</li>
          ))}
        </ul>
        <p className={muted}>
          {activeOpt ? "Dikirim lewat email." : "Saluran: email."} WhatsApp untuk staf menunggu persetujuan templat pesan.
        </p>
      </section>
    </ListPage>
  );
}

export default function LaporanTerjadwalPage() {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
