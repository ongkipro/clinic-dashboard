// "Dari sistem lama" on the profile and at the examination (PF-3): one line, the old treatments a press away. Nothing shows for a patient without it.
import { Disclosure } from "../../../../components/ui/disclosure";
import { patientOldSystem } from "../../../../modules/import/old-system";
import { ownRead } from "../../pemeriksaan/own-read";

const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export async function OldSystemLine({ patient }: { patient: string }) {
  const o = await ownRead("patient-old-system", (db) => patientOldSystem(db, patient));
  if (!o) return null;
  const list = o.treatments ?? [];
  const facts = [o.last_visit && `kunjungan terakhir ${day(o.last_visit)}`, o.visits !== null && `${o.visits} kunjungan`].filter(Boolean).join(", ");
  return (
    <div data-slot="sistem-lama" className="grid min-w-0 text-sm">
      <p className="m-0 max-w-[70ch] [overflow-wrap:anywhere]"><span className="font-medium">Dari sistem lama</span>{facts && <span className="text-muted-foreground">{`: ${facts}`}</span>}</p>
      {o.note && <p className="m-0 max-w-[70ch] whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">{o.note}</p>}
      {list.length > 0 && (
        <Disclosure summary="Perawatan di sistem lama" count={list.length}>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0 pb-1">
            {list.map((t, i) => (
              <li key={i} className="grid min-w-0 gap-0.5 py-2">
                <span className="font-medium [overflow-wrap:anywhere]">{t.treatment}</span>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[day(t.on), t.performer, t.branch].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}
