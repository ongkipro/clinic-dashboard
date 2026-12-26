// A count that shows the system quantity is submitted only with a reason per line that differs (STOCK-13, migration 0217).
import type pg from "pg";
import { noteCountLine } from "../../src/modules/inventory/counts/counts";
import { getCount } from "../../src/modules/inventory/stock";

export async function explain(db: pg.ClientBase, countId: string, note = "Selisih uji") {
  for (const l of (await getCount(db, countId)).lines) if (l.difference) await noteCountLine(db, crypto.randomUUID(), countId, l.id, note);
}
