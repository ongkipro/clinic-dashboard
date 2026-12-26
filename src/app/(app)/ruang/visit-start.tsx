"use client";
// What is asked once per visit before a start: who the patient is and in which room (AU-clinical-9). Each StartForm posts both with its own treatment, so every
// execution still stores them. The tick lives as long as the page is open: whoever opens it again, or later, matches the patient again.
import { createContext, useContext, useId, useState } from "react";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_LABEL } from "../../../components/ui/form-styles";
import { CLINICAL_CARD } from "../pemeriksaan/section";

type Choice = { id: string; name: string };
type Start = { identity: boolean; setIdentity: (on: boolean) => void; room: string; setRoom: (id: string) => void };
const VisitStart = createContext<Start>({ identity: false, setIdentity: () => {}, room: "", setRoom: () => {} });
export const useVisitStart = () => useContext(VisitStart);

/** `planned`: the room set for the visit. It is the first choice, and again when somebody sets another one. */
export function VisitStartProvider({ planned, children }: { planned: string; children: React.ReactNode }) {
  const [identity, setIdentity] = useState(false);
  const [own, setOwn] = useState<{ planned: string; room: string } | null>(null);
  const room = own?.planned === planned ? own.room : planned;
  return <VisitStart value={{ identity, setIdentity, room, setRoom: (id) => setOwn({ planned, room: id }) }}>{children}</VisitStart>;
}

/** `follows`: a treatment has material issued to a room, which counts when no room is chosen here. */
export function VisitStartCard({ rooms, follows }: { rooms: Choice[]; follows: boolean }) {
  const { identity, setIdentity, room, setRoom } = useVisitStart();
  const id = useId();
  return (
    <section aria-label="Sekali untuk kunjungan ini" className={`${CLINICAL_CARD} @container`}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-end gap-x-8 gap-y-3 @min-[44rem]:grid-cols-[minmax(0,1fr)_minmax(0,20em)]">
        {/* The label fills the 52 px row, so the whole row is the hit area (DEC-168). */}
        <label className="flex min-h-[52px] min-w-0 items-center gap-3 rounded-md border border-border px-[16px] py-1 text-sm [overflow-wrap:anywhere]">
          <input type="checkbox" defaultChecked={identity} onChange={(e) => setIdentity(e.target.checked)} className="size-5 shrink-0 accent-primary" />
          <span className="min-w-0">Identitas pasien sudah dicocokkan (nama dan tanggal lahir)</span>
        </label>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Ruang</label>
          <FormSelect id={`${id}-r`} value={room} onValueChange={setRoom} clinical>
            <option value="">{follows ? "Ikuti ruang bahan" : "Belum ditentukan"}</option>
            {rooms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormSelect>
        </div>
      </div>
    </section>
  );
}
