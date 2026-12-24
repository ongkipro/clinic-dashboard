"use client";
// What a reader can do with one recovery: check it (a clinic's wish), approve or refuse, withdraw, review after use. The link stands in the answer of
// the approval only. The database decides again who may.
import Link from "next/link";
import { useRef, useState } from "react";
import { ConfirmButton } from "../_lib/confirm-button";
import { usePost } from "../_lib/use-post";
import s from "../_lib/console.module.css";

export function RowActions({ id, state, person, vendor, mine, owner, approvers }: {
  id: string; state: string; person: string; vendor: boolean; mine: boolean; owner: boolean; approvers: number;
}) {
  const { busy, run, alert } = usePost();
  const [link, setLink] = useState<string>();
  const [copied, setCopied] = useState<"ok" | "failed">();
  const [refusing, setRefusing] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  if (link) {
    return (
      <div className={s.box}>
        <p className={s.notice} role="status">
          Disetujui. Berikan tautan ini kepada {person} selama Anda masih berbicara dengannya. Berlaku 30 menit, sekali pakai, dan hanya tampil sekarang.
        </p>
        <p className={s.link} aria-label="Tautan pemulihan">{link}</p>
        <div className={s.actions}>
          <button type="button" className={s.primary} autoFocus onClick={() => navigator.clipboard.writeText(link).then(() => setCopied("ok"), () => setCopied("failed"))}>Salin Tautan</button>
          <button type="button" className={s.plain} onClick={() => window.location.reload()}>Selesai</button>
        </div>
        {copied && (
          <p className={copied === "ok" ? s.notice : s.alert} role={copied === "ok" ? "status" : "alert"}>
            {copied === "ok" ? "Tautan disalin." : "Tautan tidak bisa disalin otomatis. Pilih teks tautan di atas lalu salin."}
          </p>
        )}
      </div>
    );
  }
  const decides = state === "checked" && owner && !mine;
  return (
    <>
      {alert}
      {state === "checked" && !decides && <p className={s.help}>{owner ? "Anda yang mengajukan. Menunggu Pemilik Platform lain." : "Menunggu Pemilik Platform."}</p>}
      {refusing ? (
        <form ref={form} method="post" className={s.fieldset} onSubmit={(e) => { e.preventDefault(); run("recovery-decide", { id, approve: false, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }); }}>
          <div className={s.field}>
            <label className={s.label} htmlFor={`tolak-${id}`}>Alasan menolak</label>
            <input className={s.input} id={`tolak-${id}`} name="reason" minLength={3} maxLength={300} placeholder="Contoh: Nama di KTP berbeda dengan kontrak" required autoFocus />
          </div>
          <div className={s.actions}>
            <button type="button" className={s.plain} onClick={() => setRefusing(false)}>Kembali</button>
            <button type="submit" className={s.danger} aria-disabled={busy}>{busy ? "Menyimpan…" : "Tolak Permintaan"}</button>
          </div>
        </form>
      ) : (
        <div className={s.actions}>
          {state === "wanted" && <Link prefetch={false} className={s.primary} href={`/vendor/pemulihan/ajukan?permintaan=${id}`}>Periksa Orangnya</Link>}
          {decides && approvers > 1 && (
            <ConfirmButton
              label="Setujui dan Buat Tautan"
              tone="primary"
              question={`Buka kembali akses ${person}? Saat tautan dipakai, kata sandi dan autentikator lama hilang dan semua sesinya berakhir${vendor ? "" : ". Owner dan Admin Pusat di setiap kliniknya diberi tahu"}.`}
              busy={busy}
              onConfirm={() => run("recovery-decide", { id, approve: true }, (d) => setLink(String(d.link)))}
            />
          )}
          {owner && (decides || state === "wanted") && <button type="button" className={s.dangerQuiet} aria-disabled={busy} onClick={() => setRefusing(true)}>Tolak</button>}
          {state !== "wanted" && (mine || (owner && state === "open")) && (
            <ConfirmButton
              label={state === "open" ? "Matikan Tautan" : "Tarik Permintaan"}
              question={state === "open" ? `Matikan tautan untuk ${person}? Tautan yang sudah diberikan tidak bisa dipakai lagi.` : `Tarik permintaan untuk ${person}?`}
              busy={busy}
              onConfirm={() => run("recovery-cancel", { id })}
            />
          )}
        </div>
      )}
    </>
  );
}

export function ReviewButton({ id, person }: { id: string; person: string }) {
  const { busy, run, alert } = usePost();
  return (
    <>
      {alert}
      <ConfirmButton label="Tandai Ditinjau" tone="plain" question={`Pemulihan akses ${person} sesuai dan tidak ada yang janggal?`} busy={busy} onConfirm={() => run("recovery-review", { id })} />
    </>
  );
}
