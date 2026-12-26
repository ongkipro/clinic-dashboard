// What a visit gives, or may start now, on the paid bill of an earlier visit (0622): the day and the receipt, no amounts. For Kasir and Ruang Tindakan.
import type pg from "pg";
import { call } from "./treatment";

export type PaidEarlier = { plan_item_id: string; name: string; started: boolean; receipt: string | null; /** the number of the earlier bill */ bill: string | null; day: string | null };
export const paidEarlier = (db: pg.ClientBase, visitId: string) => call(async () => (await db.query(`select visit_paid_earlier($1) as r`, [visitId])).rows[0].r as PaidEarlier[]);
