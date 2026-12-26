// The refusal of an export route (Keuangan, Laporan, Komisi): its status with a short text, or, for a browser that followed the link, the way back to the page
// it came from, which says why (?ekspor=<code>, the page's EXPORT_REFUSAL). The Location is relative (the proxy's host never enters it), and
// `query` carries only what the route has checked.
export function refuseExport(req: Request, page: string, status: number, [text, code]: readonly [text: string, code: string], query: Record<string, string> = {}): Response {
  const headers = { "cache-control": "private, no-store" };
  if (!req.headers.get("accept")?.includes("text/html")) return new Response(text, { status, headers: { ...headers, "content-type": "text/plain; charset=utf-8" } });
  return new Response(null, { status: 303, headers: { ...headers, location: `${page}?${new URLSearchParams({ ...query, ekspor: code })}` } });
}
// The refusals every export route shares: unusable input, a role that may not export, something that is not there.
export const COMMON = { 400: ["Isian ekspor belum benar. Kembali, lalu pilih lagi periodenya.", "isian"], 403: ["Tidak diizinkan", "akses"], 404: ["Tidak ditemukan", "data"], 429: ["Terlalu banyak unduhan. Tunggu 5 menit, lalu coba lagi.", "batas"] } as const;
// The words of ?ekspor=batas on every page an export comes back to (RATE-5: 5 downloads in 5 minutes, export_allowance).
export const LIMIT_REACHED = "Ekspor tidak dibuat: Anda sudah mengunduh 5 berkas dalam 5 menit. Tunggu 5 menit, lalu coba lagi.";
