// The PPh 23 slip a clinic sent (0331): the file for vendor finance, a platform owner or the vendor auditor. The database runs the vendor guard
// and logs the read; the type is the one sniffed from the bytes when the clinic sent it. Always a download, never shown inside the console.
import { slipFile } from "../../../../../modules/vendor/billing/console";
import { ipHeader, vendorAuth, vendorPool } from "../../../_lib/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };
const HEADERS = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const refuse = (status: number, message: string) => new Response(message, { status, headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" } });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await (await vendorAuth()).checkSession(request.headers);
  if (s.gate !== "ok") return refuse(401, "Sesi Anda berakhir. Masuk kembali.");
  if (!UUID.test(id)) return refuse(404, "Bukti potong tidak ditemukan.");
  const r = await slipFile(await vendorPool(), { token: s.token, ip: request.headers.get(ipHeader()) ?? "" }, id);
  if (!r.ok) return r.code === "ERR_NOT_FOUND" ? refuse(404, "Bukti potong tidak ditemukan.") : refuse(403, "Peran Anda tidak dapat membuka bukti potong ini.");
  return new Response(Buffer.from(r.data.content, "base64"), {
    headers: { ...HEADERS, "content-type": r.data.media_type, "content-disposition": `attachment; filename="bukti-potong-${id.slice(0, 8)}.${EXT[r.data.media_type] ?? "bin"}"` },
  });
}
