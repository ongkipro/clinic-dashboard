// Syarat DP (P08; rulebook DEPOSIT-15 to 17; DECIDED-q-privacy 2): the text a patient reads before paying a DP, who switched it on and when, and the variant
// with a forfeit that stays off unless the clinic's own legal adviser agreed. Owner only. DP itself is switched on in SET-10.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { TwoStacks } from "../../../../components/templates/settings-frame";
import { PageTitle } from "../../../../components/templates/templates";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { depositLegal } from "../../../../modules/cashier/deposits/terms";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { day, rp, thousands, when } from "../../kasir/labels";
import { PengaturanFrame, PengaturanRefused } from "../frame";
import { ActivateForm, PrintTexts, WithdrawForm } from "./forms";
import { asRead, FORFEIT_WARNING, stateText } from "./model";

export const metadata: Metadata = { title: "Syarat DP · Pengaturan" };
const text = "m-0 max-w-[80ch] whitespace-pre-line text-sm leading-relaxed [overflow-wrap:anywhere]";
const PROPOSAL = "Teks usulan. Berlaku setelah penanggung jawab klinik mengaktifkannya dengan nama dan tanggal.";

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "blocked" ? undefined : rc.active.context.actingRole;
  if (rc.kind === "blocked" || role !== "owner") return <PengaturanRefused object="syarat DP" page="/pengaturan/uang" roles={["owner"]} role={role} />;
  const c = rc.active.context;
  const d = await withTenantContext(await appPool(), c, depositLegal);
  const ctx = renderedContext(c);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const st = stateText(d);
  const on = d.approved ? (d.forfeits ? "forfeit" : "plain") : null;
  const form = { ctx, today, version: d.version, highest: d.max_amount ? thousands(d.max_amount) : d.highest_dp ? thousands(d.highest_dp) : "" };
  const status = (
      <FormSection title="Status" stacked>
        <div className="flex min-w-0 flex-wrap items-center gap-2"><StatusBadge tone={st.tone}>{st.label}</StatusBadge></div>
        <p className={text}>{st.text}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-print-hide="">
          {on !== "forfeit" && <ActivateForm {...form} again={on === "plain"} />}
          {on && <WithdrawForm ctx={ctx} today={today} />}
          <PrintTexts />
        </div>
      </FormSection>
  );
  // read before switching on: this text stands before the button that does it, also in one column
  const read = (
      <FormSection title="Teks yang dibaca pasien" description={`Versi ${d.version}. ${PROPOSAL} Tampil di halaman booking dan di kuitansi DP.`} stacked>
        <p className={text}>{asRead(d.plain, d.cutoff_hours)}</p>
      </FormSection>
  );
  const other = (
      <FormSection title="Pilihan lain: DP hangus" description="Tidak disarankan, dan tidak aktif bila Anda tidak memilihnya." stacked>
        <p className={text}>{FORFEIT_WARNING}</p>
        <Disclosure summary="Baca teksnya"><p className={text}>{asRead(d.forfeit, d.cutoff_hours)}</p></Disclosure>
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-print-hide="">
          <ActivateForm {...form} forfeits again={on === "forfeit"} />
          {on === "forfeit" && <ActivateForm {...form} />}
        </div>
      </FormSection>
  );
  return (
    <PengaturanFrame role={role} active="set-uang" body="fill">
      <TwoStacks left={read} right={<>
      {status}
      {other}
      {d.history.length > 0 && (
        <FormSection title="Riwayat" stacked>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {d.history.map((h) => (
              <li key={h.id} className="py-3 first:pt-0 last:pb-0">
                <ItemCell name={h.responsible ?? h.lawyer ?? "Owner"} badge={<StatusBadge tone={h.kind === "approved" ? "success" : "neutral"}>{h.kind === "approved" ? "Diaktifkan" : "Dinonaktifkan"}</StatusBadge>}
                  code={[day(h.approved_on), h.kind === "approved" && (h.forfeits ? "dengan DP hangus" : "tanpa DP hangus"), h.kind === "approved" && `paling banyak ${rp(h.max_amount)}`,
                    h.lawyer && h.responsible && `penasihat hukum ${h.lawyer}`, h.reference, `versi ${h.terms_version}`, `dicatat ${when(h.at)} oleh ${h.by}`].filter(Boolean).join(" · ")} />
              </li>
            ))}
          </ul>
        </FormSection>
      )}
      </>} />
    </PengaturanFrame>
  );
}

export default function Page() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Syarat DP" back={{ href: "/pengaturan/uang", label: "Uang & Kasir" }} subtitle="Teks yang dibaca pasien sebelum membayar DP." />
      <Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense>
    </main>
  );
}
