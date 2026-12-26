"use client";
// Recovery codes on screen (enrolment, security panel): copy, or keep as a small file made in the page (nothing is sent anywhere).
import { Download } from "lucide-react";
import { CopyButton } from "./copy-button";
import s from "./auth.module.css";

function download(codes: string[]) {
  const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeZone: "Asia/Jakarta" }).format(new Date());
  const text = ["Kode cadangan KlinikMu", `Dibuat ${day}. Setiap kode hanya bisa dipakai sekali.`, "Jangan bagikan kode ini kepada siapa pun.", "", ...codes, ""].join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "kode-cadangan-klinikmu.txt";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function RecoveryCodes({ codes }: { codes: string[] }) {
  return (
    <>
      <ul className={s.codes} aria-label="Kode cadangan">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className={s.secretRow}>
        <CopyButton text={codes.join("\n")} label="Salin Semua" name="Salin semua kode cadangan" done="Kode tersalin" said="Semua kode cadangan disalin." />
        <button type="button" className={s.copyButton} onClick={() => download(codes)}>
          <Download size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>Unduh Kode</span>
        </button>
      </div>
    </>
  );
}
