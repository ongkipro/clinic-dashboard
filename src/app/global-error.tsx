"use client";
// The root layout itself failed: this file replaces the whole document (Next: error.md, global-error), so it has no stylesheet and imports
// nothing but the line after a sent form. Every host can land here, a patient's page too: it does not name the product. The vendor host's CSP refuses the inline style; the
// text and the button then stand in the browser's own look, which is enough for a page nobody should see.
import { SentNote } from "../components/ui/sent-note";

const CSS = `body{margin:0;display:grid;min-height:100dvh;align-content:center;padding:32px 16px;box-sizing:border-box;background:#F0FAFE;color:#101418;font:400 1rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{width:100%;max-width:26rem;margin:0 auto}h1{margin:0;font-size:1.75rem;line-height:1.25;letter-spacing:-.02em}p{margin:12px 0 0;color:#585E67}
button{min-height:44px;margin-top:24px;padding:8px 20px;border:0;border-radius:8px;background:#0A6E86;color:#FFF;font:inherit;font-weight:600;cursor:pointer}button:focus-visible{outline:2px solid #0A6E86;outline-offset:2px}`;

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = (error as { digest?: unknown } | null | undefined)?.digest;
  const code = typeof digest === "string" && /^[A-Za-z0-9@_-]{1,40}$/.test(digest) ? digest : null;
  return (
    <html lang="id">
      <body>
        <title>Halaman belum dapat ditampilkan</title>
        <style>{CSS}</style>
        <main role="alert">
          <h1>Halaman ini belum dapat ditampilkan</h1>
          <SentNote />
          <button type="button" onClick={retry}>
            Coba Lagi
          </button>
          {code && <p>Kode {code}. Sebutkan bila Anda meminta bantuan.</p>}
        </main>
      </body>
    </html>
  );
}
