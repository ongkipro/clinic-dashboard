"use client";
import { useState } from "react";
/** One stored picture; when it can no longer be opened (consent over since the page loaded) it says so. */
export function ResultImage({ id, width, height, label }: { id: string; width: number; height: number; label: string }) {
  const [gone, setGone] = useState(false);
  return (
    <div className="grid min-w-0 place-items-center overflow-hidden rounded-lg bg-muted" style={{ aspectRatio: `${width} / ${height}` }}>
      {gone ? <p role="status" className="m-0 p-4 text-center text-sm text-muted-foreground">Gambar tidak dapat dibuka. Izinnya mungkin sudah berakhir. Muat ulang halaman.</p>
        // eslint-disable-next-line @next/next/no-img-element -- private bytes, never through the image optimiser
        : <img src={`/pasien/hasil/gambar/${id}`} alt={label} width={width} height={height} loading="lazy" onError={() => setGone(true)} className="block h-auto w-full" />}
    </div>
  );
}
