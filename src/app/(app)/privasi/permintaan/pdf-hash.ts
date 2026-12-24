// The SHA-256 of a PDF, computed in the browser: the officer picks the file handed over, only the fingerprint is posted.
export async function readPdf(file: Blob): Promise<{ sha256: string } | { error: string }> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder("latin1").decode(bytes.subarray(0, 5)) !== "%PDF-") return { error: "Berkas ini bukan PDF. Pilih berkas PDF yang diserahkan." };
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return { sha256: Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("") };
  } catch {
    return { error: "Berkas belum bisa dibaca. Coba pilih lagi." };
  }
}
