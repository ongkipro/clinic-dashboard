// Golongan produk (P17, rulebook STOCK-19, 20, 22; migration 0253): what a product is, whether it is injected, who makes it and what stands on the pack. Append-only,
// set by the pharmacist. A product without a group behaves as before until the clinic's own start date; from then on it is not sold or handed over.
import type pg from "pg";
import type { ProductClass, ProductGroup } from "../pharmacy/pharmacy";
import { command, read } from "./stock";

export type Profile = {
  item_id: string; code: string; name: string; kind: string; unit: string; registration_no: string | null;
  registration_until: string | null; registration_checked_on: string | null; registration_days: number | null; // 0388; days until it ends, below 0 once it has
  suggested: ProductGroup | null; class: ProductClass | null;
  incomplete: "group" | "number" | "mismatch" | "ended" | null; group: ProductGroup | null; head_names?: boolean; injectable: boolean; counts_injectable: boolean; no_pack_number: boolean;
  maker: string | null; form: string | null; strength: string | null; pack_content: string | null; at: string | null; by: string | null;
};
/** P3B, P18: who works at a branch and whether its front office may hand over cosmetics. */
export type BranchHandover = { id: string; name: string; pharmacist: boolean; sipa: boolean; cosmetics: boolean; at: string | null; by: string | null };
export type ProfileList = { role: string; ended_stop: { active: boolean; at: string; by: string | null } | null; start: { starts_on: string; active: boolean; at: string; by: string | null } | null; branches: BranchHandover[]; rows: Profile[] };
export type ProfileInput = { group: ProductGroup; injectable?: boolean; noPackNumber?: boolean; maker?: string | null; form?: string | null; strength?: string | null; packContent?: string | null };

export const getProfile = (db: pg.ClientBase, itemId: string) => read<Profile>(db, `select stock_item_profile_get($1) as r`, [itemId]);
/** C11 (0344): the ids of goods with a cosmetic number that the clinic keeps or uses as something to inject. */
export const cosmeticInjected = (db: pg.ClientBase) => read<string[]>(db, `select stock_cosmetic_injected() as r`, []);
export const listProfiles = (db: pg.ClientBase) => read<ProfileList>(db, `select stock_item_profile_list() as r`, []);
export async function setProfile(db: pg.ClientBase, key: string, itemId: string, i: ProfileInput) {
  const p = {
    group: i.group, injectable: i.injectable ?? false, no_pack_number: i.noPackNumber ?? false,
    ...(i.maker ? { maker: i.maker } : {}), ...(i.form ? { form: i.form } : {}), ...(i.strength ? { strength: i.strength } : {}), ...(i.packContent ? { pack_content: i.packContent } : {}),
  };
  const out = await command<string>(db, "stock_item_profile_set", key, { item_id: itemId, profile: p }, `select stock_item_profile_set($1, $2, $3::jsonb) as r`, [key, itemId, JSON.stringify(p)]);
  return { id: out.result, replayed: out.replayed };
}
/** From `startsOn` on, products without a group or a number, and medicines without their days, are refused. The owner may move it later or end it. */
export async function setPharmacyRules(db: pg.ClientBase, key: string, startsOn: string, active = true) {
  const out = await command<string>(db, "pharmacy_rules_set", key, { starts_on: startsOn, active }, `select pharmacy_rules_set($1, $2, $3) as r`, [key, startsOn, active]);
  return { id: out.result, replayed: out.replayed };
}

/** The printed stock card (STOCK-22): per movement the number on its paper and, for goods from or to a supplier, the name. At most the newest 1,001. */
export const cardDocuments = (db: pg.ClientBase, itemId: string, branchId: string | null, from: string | null, to: string | null) =>
  read<Record<string, { number: string | null; party: string | null }>>(db, `select stock_card_documents($1, $2, $3, $4) as r`, [itemId, branchId, from, to]);
