"use client";
// A one-time link that the console shows once: read it, copy it, or copy the whole message for the person it is for.
import { useState } from "react";
import { copyText } from "../../(auth)/copy-button";
import s from "./console.module.css";

export function LinkBox({ said, name, link, message, onDone }: { said: string; name: string; link: string; message?: string; onDone?: () => void }) {
  const [copied, setCopied] = useState<"Tautan" | "Pesan" | "failed">();
  const copy = async (what: "Tautan" | "Pesan", text: string) => setCopied((await copyText(text)) ? what : "failed");
  return (
    <div className={s.box} data-one-time-link="">
      <p className={s.notice} role="status">{said}</p>
      <p className={s.link} aria-label={name}>{link}</p>
      <div className={s.actions}>
        {message && <button type="button" className={s.primary} autoFocus onClick={() => copy("Pesan", message)}>Salin Pesan</button>}
        <button type="button" className={message ? s.plain : s.primary} autoFocus={!message} onClick={() => copy("Tautan", link)}>Salin Tautan</button>
        {onDone && <button type="button" className={s.plain} onClick={onDone}>Selesai</button>}
      </div>
      {copied && (
        <p className={copied === "failed" ? s.alert : s.notice} role={copied === "failed" ? "alert" : "status"}>
          {copied === "failed" ? "Tidak bisa disalin otomatis. Pilih teks tautan di atas, lalu salin." : `${copied} disalin.`}
        </p>
      )}
    </div>
  );
}
