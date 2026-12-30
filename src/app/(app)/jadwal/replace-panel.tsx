// "Petugas perlu diganti" on an appointment's page (P28, ACCESS-26): its performer left, is away or cannot work at that time. The five booking writers
// choose a colleague who is free then; the time, the state and the DP stay. Nothing is cancelled and nobody is told by the app.
import { Notice } from "../../../components/ui/notice";
import { ReplaceStaff } from "../staf/leaving-forms";
import type { RenderedContext } from "../../../modules/org/context/context";

// `held`: the booking still waits for its DP; the deadline stays. Nobody is there to perform it, so the database never lets the DP lapse, whoever
// moves or cancels it (appointment_clinic_cause, 0325).
export function ReplacePanel({ ctx, id, patient, performer, options, held }: {
  ctx: RenderedContext; id: string; patient: string; performer: string; options: { id: string; name: string }[] | null; held: boolean; // options null: this role or state cannot change it
}) {
  return (
    <Notice tone="todo" role="region" aria-label="Petugas perlu diganti" data-slot="replace-staff">
      <div className="grid min-w-0 gap-3 font-normal text-foreground">
        <p className="m-0 font-medium [overflow-wrap:anywhere]">{`Petugas perlu diganti. ${performer} tidak bisa bertugas pada jadwal ini.`}</p>
        {options === null ? <p className="m-0">Minta FO atau manajer cabang memilih penggantinya.</p>
          : options.length > 0 ? (
            <>
              <p className="m-0">{held ? "Jam dan batas waktu DP tetap. Beri tahu pasien siapa penggantinya sebelum pasien membayar." : "Jam dan DP pasien tetap. Beri tahu pasien siapa penggantinya. Bila pasien tidak mau, ubah jadwalnya atau batalkan. DP pasien tidak hangus."}</p>
              <ReplaceStaff appointmentId={id} patient={patient} options={options} ctx={ctx} />
            </>
          ) : <p className="m-0">{held ? "Tidak ada pengganti yang kosong pada jam ini. Hubungi pasien dan tawarkan jam lain." : "Tidak ada pengganti yang kosong pada jam ini. Hubungi pasien, lalu ubah jadwalnya atau batalkan. DP pasien tidak hangus."}</p>}
      </div>
    </Notice>
  );
}
