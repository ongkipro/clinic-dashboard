// Whether the clinic takes paylater (SET-14; off until the owner lists it): the small forms offer it only then. The database refuses a method that is off.
import type { Db } from "../../../db/rls/context";
import { settingValue } from "../../settings/settings";

export const takesPaylater = async (db: Db) => ((await settingValue<{ metode?: string[] }>(db, "SET-14"))?.metode ?? []).includes("paylater");
