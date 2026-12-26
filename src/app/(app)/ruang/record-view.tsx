// What was done in a finished treatment (GAPS N04): who gave the care, who assisted and supervised, room, outcome, times, materials with batch and
// expiry, device lines and the signed note with its corrections. One view for the checklist, the patient's profile and the examination sheet.
import { StatusBadge } from "../../../components/ui/status-badge";
import type { TreatmentNote, TreatmentRecord } from "../../../modules/treatment/record";
import { PointsView } from "../pemeriksaan/point-map";
import { OUTCOME_LABEL } from "./labels";
import { ObservationList } from "./observation-list";
import { materialText, moment, NOTE_KIND, NOTE_ROLE, period } from "./record-text";

const H3 = "m-0 text-sm font-semibold";
const muted = "m-0 text-sm text-muted-foreground";
const list = "m-0 grid min-w-0 list-none gap-1 p-0 text-sm [overflow-wrap:anywhere]";

function Note({ n, tz }: { n: TreatmentNote; tz: string }) {
  return (
    <li className="grid min-w-0 gap-1">
      <p className="m-0 whitespace-pre-wrap">{n.body}</p>
      {n.details_text && <p className="m-0">{n.details_text}</p>}
      <p className={muted}>
        {n.signed_at ? `${NOTE_KIND[n.kind]}, ditandatangani ${n.signed_by} (${NOTE_ROLE[n.signed_as!]}) ${moment(n.signed_at, tz)}${n.reason ? `. Alasan: ${n.reason}` : ""}` : `Ditulis ${n.written_by}, belum ditandatangani`}
      </p>
    </li>
  );
}

/** `devices`, `points`, `watched`: the room gives its own device lines and points, with their buttons, in the place of the plain ones. */
export function RecordView({ r, devices, points, watched }: { r: TreatmentRecord; watched?: React.ReactNode; devices?: React.ReactNode; points?: React.ReactNode }) {
  const tz = r.timezone;
  const facts: [string, string | null][] = [
    ["Hasil", `${OUTCOME_LABEL[r.outcome]}${r.stop_reason ? `. ${r.stop_reason}` : ""}`], ["Pelaksana", r.performer], ["Asisten", r.assistant], ["Dokter supervisi", r.supervisor],
    ["Ruang", r.room ?? "Tidak dicatat"], ["Waktu", period(r.started_at, r.finished_at, tz)],
  ];
  return (
    <div className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <dl className="m-0 grid min-w-0 gap-x-6 gap-y-2 text-sm @min-[28em]:grid-cols-2">
        {facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-muted-foreground">{k}</dt><dd className="m-0 [overflow-wrap:anywhere]">{v}</dd></div>)}
      </dl>
      {r.performer_change && <p className={muted}>{`Pelaksana dikoreksi dari ${r.performer_change.from}, ditandatangani ${r.performer_change.signed_by} (${NOTE_ROLE[r.performer_change.signed_as]}) ${moment(r.performer_change.signed_at, tz)}. Alasan: ${r.performer_change.reason}`}</p>}
      {r.assistant_change && <p className={muted}>{`Asisten dikoreksi, sebelumnya ${r.assistant_change.from ?? "tidak ada"}, ditandatangani ${r.assistant_change.signed_by} (${NOTE_ROLE[r.assistant_change.signed_as]}) ${moment(r.assistant_change.signed_at, tz)}. Alasan: ${r.assistant_change.reason}`}</p>}
      {points !== undefined ? points : r.points && r.points.points.length > 0 && (
        <div className="grid min-w-0 gap-2">
          <h3 className={H3}>Titik dan dosis yang dikerjakan</h3>
          <PointsView points={r.points.points} label="Titik yang dikerjakan" />
          {r.points.reason && <p className={muted}>{`Dikoreksi ${r.points.saved_by} ${moment(r.points.saved_at, tz)}. Alasan: ${r.points.reason}`}</p>}
        </div>
      )}
      <div className="grid min-w-0 gap-1">
        <h3 className={H3}>Bahan yang dipakai</h3>
        {r.materials.length === 0 ? <p className={muted}>Tidak ada bahan yang dicatat.</p> : <ul aria-label={`Bahan ${r.name}`} className={list}>{r.materials.map((m, i) => <li key={i}>{materialText(m)}</li>)}</ul>}
      </div>
      {devices !== undefined ? devices : r.devices.length > 0 && (
        <div className="grid min-w-0 gap-1">
          <h3 className={H3}>Alat dan setelan</h3>
          <ul aria-label={`Alat ${r.name}`} className={list}>{r.devices.map((d, i) => <li key={i}>{`${d.device}, ${d.area}: ${d.settings}`}</li>)}</ul>
        </div>
      )}
      {watched !== undefined ? watched : r.observations && r.observations.length > 0 && <div className="grid min-w-0 gap-1"><h3 className={H3}>Pantauan</h3><ObservationList rows={r.observations} tz={tz} /></div>}
      <div className="grid min-w-0 gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className={H3}>Catatan tindakan</h3>
          {r.asked !== false && !r.notes.some((n) => n.signed_at) && <StatusBadge tone="warning">Belum ditandatangani</StatusBadge>}
        </div>
        {r.notes.length === 0 ? <p className={muted}>Belum ada catatan.</p> : <ol aria-label={`Catatan ${r.name}`} className={`${list} gap-3`}>{r.notes.map((n) => <Note key={n.version} n={n} tz={tz} />)}</ol>}
      </div>
    </div>
  );
}
