// Salinan Rekam Medis of the profile with the question about the other branches (ACCESS-02, 0248), asked only by a clinic that has them.
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ownRead } from "../../pemeriksaan/own-read";
import { RecordCopy } from "./forms";

export async function RecordCopyPart({ ctx, patient }: { ctx: RenderedContext; patient: string }) {
  const n = await ownRead("branch-count", async (db) => (await db.query<{ n: number }>(`select count(*)::int as n from branches`)).rows[0].n);
  return <RecordCopy ctx={ctx} patient={patient} branches={(n ?? 0) > 1} />;
}
