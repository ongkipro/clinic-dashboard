// Quick replies of the clinic and the internal note on a chat (VF-1, migration 0482). A note is sealed like a message text and has no way out: nothing
// that sends reads conversation_notes. The definers decide who may read and write.
import { createHash } from "node:crypto";
import type pg from "pg";
import { runCommand } from "../../../lib/command";
import { encryptField } from "../../../lib/keys/envelope";
import { requireKekRing } from "../../../lib/keys/runtime";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { call, dekRef, InboxError, open, staffKeys } from "./inbox";

export type QuickReply = { id: string; branch_id: string | null; branch_name: string | null; title: string; body: string; active: boolean; version: number; updated_at: string;
  saved_by: string; editable: boolean };
export type QuickReplies = { role: string; can_write: boolean; every_branch: boolean; limit: number; used: number; replies: QuickReply[] };
export const quickReplies = (db: pg.ClientBase) => call(async () => (await db.query(`select quick_reply_list() r`)).rows[0].r as QuickReplies);

export type QuickReplyInput = { id?: string; version?: number; branchId: string | null; title: string; body: string; active: boolean };
export async function saveQuickReply(db: pg.ClientBase, key: string, i: QuickReplyInput): Promise<string> {
  const p = { ...(i.id ? { id: i.id, version: i.version ?? 0 } : {}), branch_id: i.branchId, title: i.title.trim(), body: i.body.trim(), active: i.active };
  const out = await call(() => runCommand<string>(db, { command: "inbox.quick_reply", key, body: p }, async (c) =>
    (await c.query(`select quick_reply_save($1, $2::jsonb) r`, [key, JSON.stringify(p)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return out.result;
}

const P_NOTE = "message.note";
export const NOTE_MAX = 500;
export type ChatNote = { id: string; body: string | null; author_name: string; at: string };
export async function addNote(db: pg.ClientBase, key: string, conversationId: string, text: string): Promise<string> {
  await assertProductionGoLive(db);
  const body = text.trim();
  if (!body || body.length > NOTE_MAX) throw new InboxError("ERR_INVALID_INPUT", "note");
  const sealed = encryptField(requireKekRing(), (await staffKeys(db, true))!, P_NOTE, body);
  const out = await call(() => runCommand<string>(db, { command: "inbox.note", key, body: { conversation_id: conversationId, digest: createHash("sha256").update(body).digest("hex") } },
    async (c) => (await c.query(`select inbox_note_add($1, $2, $3, $4) r`, [key, conversationId, sealed, dekRef(sealed)])).rows[0].r as string));
  if (!out.ok) throw out.error;
  return out.result;
}
/** Newest first. */
export async function chatNotes(db: pg.ClientBase, conversationId: string): Promise<ChatNote[]> {
  const rows = (await call(() => db.query(`select id, body_enc, author_name, to_json(at) #>> '{}' as at from inbox_note_list($1)`, [conversationId]))).rows as (Omit<ChatNote, "body"> & { body_enc: string })[];
  const keys = rows.length ? await staffKeys(db, false) : null;
  return rows.map(({ body_enc, ...r }) => ({ ...r, body: open(keys, P_NOTE, body_enc) }));
}
