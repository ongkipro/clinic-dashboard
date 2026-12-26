"use client";
// Buka Foto under a message (VW-4). The photo is asked only when pressed: each opening stands in Log Audit.
import { ImageIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";

/** `from`: the folder of the route that serves it; the photos of a complaint use the same button (../keluhan). */
export function MessagePhoto({ id, label, from = "/pesan/foto" }: { id: string; label: string; from?: string }) {
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function open() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await fetch(`${from}/${id}`, { cache: "no-store" });
      const type = r.headers.get("content-type") ?? "";
      if (r.ok && type.startsWith("image/")) setUrl(URL.createObjectURL(await r.blob()));
      else setError(!r.ok && type.startsWith("text/plain") ? await r.text() : "Foto belum bisa dibuka. Muat ulang halaman.");
    } catch {
      setError("Foto belum bisa dibuka. Periksa koneksi, lalu coba lagi.");
    }
    setBusy(false);
  }
  if (url) {
    return (
      <span className="grid min-w-0 justify-items-start gap-1">
        {/* eslint-disable-next-line @next/next/no-img-element -- a private photo held in this page only */}
        <img src={url} alt={label} className="block h-auto max-h-[60dvh] max-w-full rounded-[var(--radius-field)] border border-border" />
        <Button type="button" variant="ghost" size="sm" onClick={() => setUrl(undefined)}>Tutup Foto</Button>
      </span>
    );
  }
  return (
    <span className="grid min-w-0 justify-items-start gap-1">
      <Button type="button" variant="outline" size="sm" aria-disabled={busy} aria-busy={busy} onClick={open}><ImageIcon aria-hidden="true" />{busy ? "Membuka…" : "Buka Foto"}</Button>
      {error && <span role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{error}</span>}
    </span>
  );
}
