// Sumber pasien on the profile (x-b-growth, 0377): where the patient heard of the clinic, where that is known from, and the earlier answers.
import { PATIENT_SOURCE, SOURCE_WRITERS } from "../../../../modules/crm/sources/labels";
import { sourceOf } from "../../../../modules/crm/sources/sources";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ownRead } from "../../pemeriksaan/own-read";
import { EditSource } from "./source-form";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";
const at = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(d));

export async function SourcePart({ ctx, patient }: { ctx: RenderedContext; patient: string }) {
  const r = await ownRead("patient-source", (db) => sourceOf(db, patient).then((x) => ({ x })));
  if (!r?.x) return <p className={muted}>Belum bisa dimuat. Muat ulang halaman.</p>;
  const { source, basis, history } = r.x;
  const now = history.find((h) => !h.until);
  const past = history.filter((h) => h.until);
  return (
    <div className="grid min-w-0 justify-items-start gap-3">
      {source ? (
        <div className="grid min-w-0 gap-0.5 text-sm">
          <span className="font-medium">{PATIENT_SOURCE[source]}</span>
          <span className="text-muted-foreground">{basis === "lead" ? "Dari lead pasien ini" : basis === "booking" ? "Dari booking online pertamanya" : now ? `Dicatat ${now.by}, ${at(now.at)}` : "Dicatat staf"}</span>
        </div>
      ) : <p className={muted}>Belum dicatat.</p>}
      {past.length > 0 && (
        <ul aria-label="Jawaban sebelumnya" className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm text-muted-foreground">
          {past.map((h) => <li key={h.at}>{`Sebelumnya ${PATIENT_SOURCE[h.source]}, dicatat ${h.by}, ${at(h.at)}`}</li>)}
        </ul>
      )}
      {SOURCE_WRITERS.includes(ctx.r) && <EditSource ctx={ctx} patient={patient} current={source} recorded={basis === "recorded"} />}
    </div>
  );
}
