// Status Backup view (UX-32 ▸ Backup; DR-1; T-122 D7).
import { FormRow, FormSection } from "../../../../components/templates/form-page";
import { ListPage } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { instant, TARGETS, type BackupModel, type Signal } from "./model";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

function SignalCard({ id, title, s, staleText }: { id: string; title: string; s: Signal; staleText: string }) {
  return (
    <li className="grid min-w-0 content-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 @t4/page:p-6" data-signal={id} data-state={s.kind}>
      <p className={muted}>{title}</p>
      {s.kind === "not_measured" ? (
        <>
          {/* Unknown is not "fine": warning tone, and the honest reason (DEC-127 not_measured). */}
          <StatusBadge tone="warning" className="justify-self-start">Belum terpantau</StatusBadge>
          <p className={muted}>{`${s.why}.`}</p>
        </>
      ) : (
        <>
          <p className="m-0 text-base font-medium [overflow-wrap:anywhere]">{`${instant(s.at)} WIB`}</p>
          {s.stale ? (
            <StatusBadge tone="warning" className="justify-self-start">{staleText}</StatusBadge>
          ) : (
            <StatusBadge tone="success" className="justify-self-start">Tercatat</StatusBadge>
          )}
          <p className={muted}>{`Bukti KlinikMu: ${s.evidence}`}</p>
        </>
      )}
    </li>
  );
}

// F2-06 (a): the page container lives on <main> (page.tsx) like every other page; this view fills it.
export function BackupView({ model, role }: { model: BackupModel; role?: string }) {
  return (
    // The way to the export is the page's own tab (Privasi & Data), so the head has no button for it.
    <ListPage pair
      as="section"
      title="Status Backup"
      subtitle={model.kind === "blocked" ? undefined : "Kapan data klinik terakhir dicadangkan KlinikMu."}
      state={model.kind === "blocked" ? { kind: "permission", object: "status backup", page: "/ekspor/backup", role } : { kind: "rows" }}
    >
      {model.kind === "ok" && (
        <>
          {model.backup.kind === "not_measured" && model.drill.kind === "not_measured" ? (
            // nothing measured: one notice, not a card per signal with the same words
            <section aria-label="Status backup dari KlinikMu" data-state="not_measured" className="grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[700px]:px-6 min-[700px]:py-5">
              <h2 className="m-0 text-base font-semibold text-foreground">Backup terakhir</h2>
              <StatusBadge tone="warning" className="justify-self-start">Belum terpantau</StatusBadge>
              <p className="m-0 max-w-[70ch] text-sm text-foreground">{`${model.backup.why}, begitu juga hasil uji pemulihan. Tanyakan laporan backup terakhir kepada KlinikMu.`}</p>
            </section>
          ) : (
            <ul aria-label="Status backup dari KlinikMu" className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4 p-0">
              <SignalCard id="backup" title="Backup terakhir" s={model.backup} staleText="Lebih dari 26 jam" />
              <SignalCard id="drill" title="Uji pemulihan terakhir" s={model.drill} staleText="Lebih dari satu kuartal" />
            </ul>
          )}
          <FormSection title="Target pemulihan" description="Angka ini target dari KlinikMu, belum hasil uji. Pemulihan dilakukan oleh KlinikMu, tidak dari halaman ini.">
            <FormRow label="Data yang bisa hilang"><p className="m-0 text-sm">{`Paling banyak ${TARGETS.rpoMinutes} menit terakhir`}</p></FormRow>
            <FormRow label="Layanan pulih"><p className="m-0 text-sm">{`Dalam ${TARGETS.rtoHours} jam`}</p></FormRow>
          </FormSection>
        </>
      )}
    </ListPage>
  );
}
