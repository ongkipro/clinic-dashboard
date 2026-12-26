// The photo of one WhatsApp message (VW-4): fetched from Meta by the first person who opens it, then from the stored copy. The database decides who may open it
// and writes each opening down (inbox_media_open, inbox_media_store). A refusal is one plain sentence, shown under the message (../../photo.tsx).
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { UUID } from "../../../../../lib/form";
import { logFailure } from "../../../../../lib/log";
import { configuredInboxPort } from "../../../../../modules/messaging/cloud/cloud";
import { openMessagePhoto } from "../../../../../modules/messaging/inbox/media";
import { appPool, requestContext } from "../../../../../modules/org/context/store";

const HEAD = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const say = (status: number, text: string) => new Response(text, { status, headers: { ...HEAD, "content-type": "text/plain; charset=utf-8" } });
const NONE = "Foto tidak ditemukan. Muat ulang halaman.";
const WHY: Record<string, [number, string]> = {
  media_expired: [410, "Foto ini sudah tidak ada di WhatsApp. Minta pasien mengirim ulang."],
  media_too_large: [413, "Foto ini terlalu besar untuk dibuka di sini. Minta pasien mengirim ulang sebagai foto biasa."],
  media_type: [415, "Lampiran ini bukan foto yang bisa dibuka di sini."],
  media_unlinked: [409, "WhatsApp klinik sudah tidak terhubung, jadi foto ini tidak bisa diambil lagi."],
  media_cut: [502, "Foto ini belum terambil utuh. Coba buka lagi. Bila tetap begitu, minta pasien mengirim ulang."],
  media_unavailable: [502, "WhatsApp belum menjawab. Coba buka lagi."],
  live_graph_not_configured: [409, "WhatsApp belum terhubung, jadi foto belum bisa dibuka."],
};

export async function GET(_req: Request, ctx: RouteContext<"/pesan/foto/[id]">): Promise<Response> {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return say(404, NONE);
  const rc = await requestContext();
  if (rc.kind !== "ok") return say(404, NONE);
  try {
    const pool = await appPool();
    const f = await openMessagePhoto((fn) => withTenantContext(pool, rc.active.context, fn), id, { port: configuredInboxPort() });
    return new Response(new Uint8Array(f.bytes), { headers: { ...HEAD, "content-type": f.contentType, "content-length": String(f.bytes.length),
      "content-disposition": "inline", "content-security-policy": "default-src 'none'; sandbox" } });
  } catch (e) {
    if (e instanceof CommandError) return say(...(WHY[(e as { reason?: string }).reason ?? ""] ?? [404, NONE]));
    logFailure("pesan: photo failed", e);
    return say(500, "Foto belum bisa dibuka. Coba lagi.");
  }
}
