// Serahkan as a pharmacist does it (0598): the medicine's use is answered and its label printed before "Etiket benar dan sudah ditempel" is ticked.
// Only what is missing is done: an answer or a label that is already there stays as the test made it. What the preparation is refused is left to the hand-over to say.
import type pg from "pg";
import { getDispensing, handOver as hand, printLabel, setDispensingUse } from "../../src/modules/pharmacy/pharmacy";

export const handOver: typeof hand = async (db, key, id, h) => {
  if (h.checks.label) await labelled(db, id);
  return hand(db, key, id, h);
};
export async function labelled(db: pg.ClientBase, id: string): Promise<void> {
  await db.query("savepoint labelled");
  try {
    const d = await getDispensing(db, id);
    if (d.state === "queued" || d.state === "prepared") {
      if (d.use_open) await setDispensingUse(db, crypto.randomUUID(), id, false);
      if (!d.label) await printLabel(db, crypto.randomUUID(), id);
    }
    await db.query("release savepoint labelled");
  } catch {
    await db.query("rollback to savepoint labelled");
  }
}
