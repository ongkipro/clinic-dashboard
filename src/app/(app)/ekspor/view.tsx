// Ekspor Data view (UX-32, PR-52; T-122).
// Single primary action (Mulai Ekspor); download is a guarded POST form (never GET/prefetch).
import { FormColumns, FormSection } from "../../../components/templates/form-page";
import { ListPage, RowList } from "../../../components/templates/templates";
import { Disclosure } from "../../../components/ui/disclosure";
import { EmptyState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import type { RenderedContext } from "../../../modules/org/context/context";
import { DownloadExportForm, StartExportForm } from "./forms";
import { failureText, instant, NEW_EXPORT, remaining, ROUTE, size, STATE_LABEL, type EksporModel, type Job } from "./model";

const TITLE = "Ekspor Data Klinik";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

function JobRow({ j, now, ctx }: { j: Job; now: string; ctx: RenderedContext | null }) {
  const st = STATE_LABEL[j.state];
  const left = j.state === "ready" ? remaining(j.expiresAt, now) : null;
  return (
    <li
      className="grid min-w-0 gap-2 px-[16px] py-3"
      data-state={j.state}
      data-export-id={j.id}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{`Diminta ${instant(j.requestedAt)}`}</span>
        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
      </div>
      <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-x-4 gap-y-1 text-sm">
        <div className="min-w-0">
          <dt className={muted}>Ukuran</dt>
          <dd className="tabular m-0">{size(j.sizeBytes)}</dd>
        </div>
        <div className="min-w-0">
          <dt className={muted}>Berkas</dt>
          <dd className="tabular m-0">{j.fileCount ?? "Belum ada"}</dd>
        </div>
        <div className="min-w-0">
          <dt className={muted}>Kedaluwarsa</dt>
          <dd className="m-0 [overflow-wrap:anywhere]">{j.expiresAt ? `${instant(j.expiresAt)}${left ? ` (${left})` : ""}` : j.state === "failed" || j.state === "expired" ? "Tidak ada" : "24 jam setelah siap"}</dd>
        </div>
      </dl>
      {j.manifestSha256 && (
        <Disclosure summary="Detail teknis">
          <p className={muted}>Sidik daftar isi berkas (SHA-256), untuk memastikan berkas yang diunduh tidak berubah:</p>
          <p className="tabular m-0 text-xs [overflow-wrap:anywhere]">{j.manifestSha256}</p>
        </Disclosure>
      )}
      {j.state === "failed" && <p className={muted}>{`Ekspor gagal: ${failureText(j.errorCode)}. Mulai ekspor baru.`}</p>}
      {j.state === "expired" && <p className={muted}>Berkas sudah dihapus setelah 24 jam. Mulai ekspor baru bila masih diperlukan.</p>}
      {j.canDownload && ctx && <DownloadExportForm ctx={ctx} exportId={j.id} />}
    </li>
  );
}

// F2-06 (a): the page container lives on <main> (page.tsx) like every other page; this view fills it.
export function EksporView({ model, ctx = null, role }: { model: EksporModel; ctx?: RenderedContext | null; role?: string }) {
  const history = model.kind === "ok" && (
    <FormSection title="Riwayat ekspor" description="Statusnya diperbarui sendiri saat berkasnya siap." stacked>
      {!model.canStart && <WorklistRefresh />}
      {model.jobs.length === 0 ? <EmptyState message="Belum ada ekspor." /> : (
        <RowList label="Riwayat ekspor">
          {model.jobs.map((j) => (
            <JobRow key={j.id} j={j} now={model.now} ctx={ctx} />
          ))}
        </RowList>
      )}
    </FormSection>
  );
  return (
    <ListPage
      as="section"
      title={TITLE}
      subtitle={model.kind === "blocked" ? undefined : "Salin seluruh data klinik, semua cabang, ke satu berkas ZIP."}
      state={
        model.kind === "blocked" ? { kind: "permission", object: "ekspor data klinik", page: ROUTE, role }
        : model.kind === "error" ? { kind: "error", message: "Daftar ekspor belum dapat ditampilkan. Tidak ada yang berubah.", retryHref: ROUTE }
        : { kind: "rows" }
      }
    >
      {model.kind === "ok" && (
        <FormColumns
          side={
              <FormSection title="Isi berkas" stacked>
                <ul className="m-0 grid list-disc gap-1 pl-5 text-sm text-foreground">
                  <li>Rekam medis (PDF dan format standar FHIR)</li>
                  <li>Foto klinis dan tanda tangan persetujuan</li>
                  <li>Persetujuan, penolakan, alergi, resep, dan alat yang dipakai (CSV, bisa dibuka di Excel)</li>
                  <li>Janji temu, keluhan, insiden, dan stok (CSV)</li>
                  <li>Keuangan dan CRM (CSV)</li>
                </ul>
                <Disclosure summary="Detail teknis">
                  <p className={muted}>Rekam medis sebagai bundle FHIR dan PDF per rekam, media klinis terpisah, data keuangan dan CRM sebagai CSV, dengan manifest SHA-256 untuk setiap berkas.</p>
                </Disclosure>
              </FormSection>
          }
        >
          {model.canStart && ctx ? (
            <StartExportForm ctx={ctx} />
          ) : (
            <FormSection title={NEW_EXPORT.title} description={NEW_EXPORT.description} stacked>
              <p role="status" className="m-0 text-sm font-medium">{`${model.startBlocked ?? "Ekspor tidak tersedia saat ini"}.`}</p>
            </FormSection>
          )}
          {history}
        </FormColumns>
      )}
    </ListPage>
  );
}
