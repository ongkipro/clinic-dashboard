"use server";
// Notifikasi action (PR-54; HYG-NAV-1): Tandai Selesai — acknowledge one notification for everyone it was raised to (notification_ack:
// the caller must be able to see it; once only). Tandai Dibaca (0578) — one piece of news, or all of it up to the moment the page was drawn; for this
// person only, and never work. Refuses a form rendered in another context first (HYG-009 B2-1).
import type pg from "pg";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { unsure } from "../../../../lib/unsure";
import { ack, read, readAll } from "../../../../modules/notifications/notifications";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";

export type AckState = { error?: string; n?: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const textOf = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");

export async function ackAction(p: AckState, f: FormData): Promise<AckState> {
  return act(p, f, ack);
}

/** One piece of news (`id`), or with `until` all of it. */
export async function readAction(p: AckState, f: FormData): Promise<AckState> {
  const until = new Date(textOf(f, "until"));
  if (textOf(f, "until")) return Number.isNaN(until.getTime()) ? { error: "Notifikasi tidak dikenali. Muat ulang halaman.", n: (p.n ?? 0) + 1 } : act(p, f, (db) => readAll(db, until), true);
  return act(p, f, read);
}

async function act(p: AckState, f: FormData, run: (db: pg.ClientBase, id: string) => Promise<unknown>, all = false): Promise<AckState> {
  const n = (p.n ?? 0) + 1;
  const id = textOf(f, "id");
  if (!all && !UUID.test(id)) return { error: "Notifikasi tidak dikenali. Muat ulang halaman.", n };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Peran ini tidak dapat melakukan aksi ini.", n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => run(db, id));
  } catch (e) {
    if (e instanceof CommandError) return { error: "Notifikasi tidak ditemukan atau sudah ditandai. Muat ulang halaman.", n };
    return { error: unsure("notifikasi", e), n };
  }
  revalidatePath("/saya/notifikasi");
  return { n };
}
