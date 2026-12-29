"use client";
// A one-time link that the console shows once: read it, copy it, or copy the whole message for the person it is for.
import { useState } from "react";
import { copyText } from "../../(auth)/copy-button";
import { Button } from "../../../components/ui/button";
import { Notice } from "../../../components/ui/notice";

export function LinkBox({ said, name, link, message, onDone }: { said: string; name: string; link: string; message?: string; onDone?: () => void }) {
  const [copied, setCopied] = useState<"Tautan" | "Pesan" | "failed">();
  const copy = async (what: "Tautan" | "Pesan", text: string) => setCopied((await copyText(text)) ? what : "failed");
  return (
    <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4" data-one-time-link="">
      <Notice tone="success">{said}</Notice>
      <p className="m-0 rounded-md border border-border bg-background px-3 py-2.5 font-mono text-[0.8125rem] break-all select-all" aria-label={name}>{link}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {message && <Button type="button" autoFocus onClick={() => copy("Pesan", message)}>Salin Pesan</Button>}
        <Button type="button" variant={message ? "outline" : "default"} autoFocus={!message} onClick={() => copy("Tautan", link)}>Salin Tautan</Button>
        {onDone && <Button type="button" variant="outline" onClick={onDone}>Selesai</Button>}
      </div>
      {copied && (
        <Notice tone={copied === "failed" ? "danger" : "success"}>
          {copied === "failed" ? "Tidak bisa disalin otomatis. Pilih teks tautan di atas, lalu salin." : `${copied} disalin.`}
        </Notice>
      )}
    </div>
  );
}
