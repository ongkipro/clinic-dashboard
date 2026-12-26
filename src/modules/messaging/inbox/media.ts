// The photo a patient sends by WhatsApp (PR-28, TD-23; VW-4, migration 0468). Meta keeps it 7 days behind its media id. The first person who opens it has
// it fetched through the port, outside any transaction, checked by its own bytes, sealed for this message and stored; later openings read the stored copy.
// The definers decide who may open it and write each opening down; the photo goes away together with the text of its chat.
import type pg from "pg";
import { decryptField } from "../../../lib/keys/envelope";
import { requireKekRing, tenantKeys } from "../../../lib/keys/runtime";
import { openObject, sealObject } from "../../../lib/object-store/crypt";
import { cutOff } from "../../../lib/whole-image";
import { sniff } from "../../clinical/media/image";
import { deployEnv } from "../../vendor/profile/profile";
import { call, InboxError, type InTx } from "./inbox";
import { mockInboxPort } from "./mock";
import { type InboxPort, MediaFetchError } from "./port";

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
const isPhoto = (t: string | null | undefined): t is (typeof PHOTO_TYPES)[number] => (PHOTO_TYPES as readonly string[]).includes(t ?? "");
/** What WhatsApp said it is: only then a photo is offered. A document, a voice note or a video is read on the clinic's phone. */
export const isPhotoMessage = (m: { kind: string; media_mime_type: string | null }) => m.kind === "media" && isPhoto(m.media_mime_type?.split(";")[0].trim().toLowerCase());
const MAX_BYTES = 5_242_880; // Meta's own limit for a photo; the table refuses more
const place = (tenantId: string, messageId: string) => `tenants/${tenantId}/message-media/${messageId}`;

type Row = { content_type: string | null; sealed: Buffer | null; media_meta_id: string | null; media_mime_type: string | null; phone_number_id: string | null; encrypted_token: string | null };
export async function openMessagePhoto(tx: InTx, messageId: string, o: { port?: InboxPort } = {}): Promise<{ contentType: string; bytes: Buffer }> {
  const ring = requireKekRing();
  const got = await tx(async (db: pg.ClientBase) => {
    const row = (await call(() => db.query(`select * from inbox_media_open($1)`, [messageId]))).rows[0] as Row | undefined;
    const tenantId = (await db.query(`select app_tenant_id() t`)).rows[0].t as string;
    return { row, tenantId, keys: row?.encrypted_token ? await tenantKeys(db, tenantId) : null };
  });
  const { row, tenantId, keys } = got;
  if (row?.sealed) return { contentType: row.content_type!, bytes: openObject(ring, place(tenantId, messageId), row.sealed) };
  if (!row?.media_meta_id || !isPhotoMessage({ kind: "media", media_mime_type: row.media_mime_type })) throw new InboxError("ERR_INVALID_INPUT", "media_type");
  if (!row.phone_number_id || !row.encrypted_token || !keys) throw new InboxError("ERR_NOT_AVAILABLE", "media_unlinked");
  if (!o.port && deployEnv() === "production") throw new InboxError("ERR_NOT_AVAILABLE", "live_graph_not_configured"); // the default port is the mock
  let bytes: Buffer;
  try {
    bytes = await (o.port ?? mockInboxPort()).fetchMedia({ mediaId: row.media_meta_id, phoneNumberId: row.phone_number_id,
      accessToken: decryptField(ring, keys, "waba.token", row.encrypted_token), maxBytes: MAX_BYTES });
  } catch (e) {
    const why = e instanceof MediaFetchError ? e.why : "unavailable";
    console.error("inbox: photo not fetched", { message: messageId, why }); // ids and codes only (W-10)
    throw new InboxError(why === "expired" ? "ERR_NOT_FOUND" : why === "too_large" ? "ERR_INVALID_INPUT" : "ERR_NOT_AVAILABLE", `media_${why}`);
  }
  if (bytes.length > MAX_BYTES) throw new InboxError("ERR_INVALID_INPUT", "media_too_large");
  const contentType = sniff(bytes)?.contentType; // the bytes decide, not what the sender's phone called them
  if (!isPhoto(contentType)) throw new InboxError("ERR_INVALID_INPUT", "media_type");
  if (cutOff(bytes)) throw new InboxError("ERR_NOT_AVAILABLE", "media_cut"); // not kept: WhatsApp still has it, so the next opening fetches it again
  const sealed = sealObject(ring, place(tenantId, messageId), bytes);
  await tx((db) => call(() => db.query(`select inbox_media_store($1, $2, $3, $4)`, [messageId, contentType, bytes.length, sealed])));
  return { contentType, bytes };
}
