// Dokter utama on the profile (CF-9): a name and a day, for everyone who books or treats at this branch.
import "server-only";
import { mainDoctor } from "../../../../modules/clinical/doctors/doctors";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ownRead } from "../../pemeriksaan/own-read";
import { MainDoctorForm } from "./dokter-form";

const WHY = { wish: "keinginan pasien", plan: "mengikuti rencana", left: "dokter sebelumnya berhenti" } as const;
const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
export async function MainDoctorPart({ ctx, patient, at }: { ctx: RenderedContext; patient: string; at: (iso: string) => string }) {
  const d = await ownRead("main-doctor", (db) => mainDoctor(db, patient));
  if (!d) return <p className={muted}>Dokter utama belum dapat ditampilkan. Muat ulang halaman.</p>;
  return (
    <div className="grid min-w-0 justify-items-start gap-3">
      {d.now ? (
        <div className="grid min-w-0 gap-0.5">
          <p className="m-0 font-medium [overflow-wrap:anywhere]">{d.now.name}</p>
          <p className={muted}>{`Dipilih ${at(d.now.at)} oleh ${d.now.by}, ${WHY[d.now.why]}.`}</p>
          {!d.now.here && <p className="m-0 text-sm text-warning">{d.now.works ? "Dokter ini tidak bertugas di cabang ini." : "Dokter ini sudah tidak bertugas di klinik. Pilih dokter lain."}</p>}
        </div>
      ) : <p className={muted}>{d.plan ? `Belum dipilih. Rencananya dipegang ${d.plan.name}.` : "Belum dipilih. Boleh dikosongkan."}</p>}
      {d.doctors.length > 0 && <MainDoctorForm ctx={ctx} patient={patient} d={d} />}
    </div>
  );
}
