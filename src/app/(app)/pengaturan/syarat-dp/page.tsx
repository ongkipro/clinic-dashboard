// Syarat DP (P08; rulebook DEPOSIT-15 to 17): the draft texts the lawyer has to read, what he answered, and whether DP is open for real patients. Owner
// only. Every text here is a draft: this page publishes nothing and switches nothing on.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { depositLegal } from "../../../../modules/cashier/deposits/terms";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { TREATMENT_TERMS_DRAFT } from "../../../../modules/public-site/legal-drafts";
import { day, rp, thousands, when } from "../../kasir/labels";
import { PengaturanFrame, PengaturanRefused } from "../frame";
import { ApproveForm, PrintDrafts, WithdrawForm } from "./forms";
import { stateText } from "./model";

export const metadata: Metadata = { title: "Syarat DP — Pengaturan — Clinic Dashboard" };
const text = "m-0 text-sm leading-relaxed [overflow-wrap:anywhere]";

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "blocked" ? undefined : rc.active.context.actingRole;
  if (rc.kind === "blocked" || role !== "owner") return <PengaturanRefused object="syarat DP" page="/pengaturan/uang" role={role} />;
  const c = rc.active.context;
  const d = await withTenantContext(await appPool(), c, depositLegal);
  const ctx = renderedContext(c);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const st = stateText(d);
  return (
    <PengaturanFrame role={role} active="set-uang">
      <FormSection title="Status" stacked>
        <div className="flex min-w-0 flex-wrap items-center gap-2"><StatusBadge tone={st.tone}>{st.label}</StatusBadge></div>
        <p className={text}>{st.text}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-print-hide="">
          <ApproveForm ctx={ctx} today={today} version={d.version} highest={d.highest_dp ? thousands(d.highest_dp) : ""} />
          {d.approved && <WithdrawForm ctx={ctx} today={today} />}
          <PrintDrafts />
        </div>
      </FormSection>
      <FormSection title="Draf 1: DP tanpa hangus" description={`Versi ${d.version}. Angka dan kontak diisi sendiri oleh aplikasi.`} stacked><p className={text}>{d.plain}</p></FormSection>
      <FormSection title="Draf 2: DP dengan hangus" description={`Versi ${d.version}. Sama dengan draf 1, ditambah kalimat DP menjadi hak klinik.`} stacked><p className={text}>{d.forfeit}</p></FormSection>
      <FormSection title="Draf 3: syarat layanan" description="Belum tayang di mana pun. Setelah disetujui, teksnya dipasang di situs klinik." stacked>
        {TREATMENT_TERMS_DRAFT.map((p) => (
          <div key={p.title} className="grid min-w-0 gap-1">
            <h3 className="m-0 text-sm font-medium">{p.title}</h3>
            {p.lines.map((l) => <p key={l} className={text}>{l}</p>)}
          </div>
        ))}
      </FormSection>
      {d.history.length > 0 && (
        <FormSection title="Riwayat jawaban advokat" stacked>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {d.history.map((h) => (
              <li key={h.id} className="py-3 first:pt-0 last:pb-0">
                <ItemCell name={h.lawyer} badge={<StatusBadge tone={h.kind === "approved" ? "success" : "neutral"}>{h.kind === "approved" ? "Disetujui" : "Ditarik"}</StatusBadge>}
                  code={[`dijawab ${day(h.approved_on)}`, h.reference, h.kind === "approved" && (h.forfeits ? "dengan DP hangus" : "tanpa DP hangus"), h.kind === "approved" && `paling banyak ${rp(h.max_amount)}`,
                    `versi ${h.terms_version}`, `dicatat ${when(h.at)} oleh ${h.by}`].filter(Boolean).join(" · ")} />
              </li>
            ))}
          </ul>
        </FormSection>
      )}
    </PengaturanFrame>
  );
}

export default function Page() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Syarat DP" back={{ href: "/pengaturan/uang", label: "Uang & Kasir" }} subtitle="Teks yang dibaca pasien sebelum membayar DP, dan jawaban advokat klinik." />
      <Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense>
    </main>
  );
}
