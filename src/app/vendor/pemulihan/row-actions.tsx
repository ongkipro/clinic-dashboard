"use client";
// What a reader can do with one recovery: check it (a clinic's wish), approve or refuse, withdraw, review after use. The link stands in the answer of
// the approval only: the card says "Tautan aktif" itself, nothing refreshes for it, and other rows save without a reload. The database decides again who may.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type RecoveryState, STATE } from "../../../modules/vendor/recovery/labels";
import { ConfirmButton } from "../_lib/confirm-button";
import { LinkBox } from "../_lib/link-box";
import { usePostHere } from "../_lib/use-post";
import s from "../_lib/console.module.css";

type Row = { id: string; state: RecoveryState; person: string; vendor: boolean; mine: boolean; owner: boolean; approvers: number };

/** One running recovery. `children`: its facts, drawn by the server. */
export function RecoveryCard({ where, self, children, ...row }: Row & { where: string; self: boolean; children: React.ReactNode }) {
  const [approved, setApproved] = useState(false);
  const state = approved && row.state === "checked" ? "open" : row.state;
  return (
    <li className={`${s.card} group/rec`} data-recovery={row.id} data-state={state}>
      <div className={s.rowHead}>
        <div>
          <p className={s.cardTitle}>{row.person}</p>
          <p className={s.help}>{where}</p>
        </div>
        <StatusBadge tone={STATE[state].tone}>{STATE[state].label}</StatusBadge>
      </div>
      {children}
      {self ? <p className={s.help}>Ini akun Anda sendiri. Orang lain yang mengurusnya.</p> : <RowActions {...row} state={state} onApproved={() => setApproved(true)} />}
    </li>
  );
}

function RowActions({ id, state, person, vendor, mine, owner, approvers, onApproved }: Row & { onApproved: () => void }) {
  const { busy, run, setBusy, refresh, alert } = usePostHere();
  const [link, setLink] = useState<string>();
  // The link is shown here only: a reload or a closed tab asks first, as with the recovery codes (aktifkan-2fa).
  useEffect(() => {
    if (!link) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [link]);
  const [refusing, setRefusing] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  if (link) {
    return (
      <LinkBox
        said={`Disetujui. Berikan tautan ini kepada ${person} selama Anda masih berbicara dengannya. Berlaku 30 menit, sekali pakai, dan hanya tampil sekarang.`}
        name="Tautan pemulihan"
        link={link}
        onDone={() => { setLink(undefined); refresh(); }}
      />
    );
  }
  const decides = state === "checked" && owner && !mine;
  return (
    <>
      {alert}
      {state === "checked" && !decides && <p className={s.help}>{owner ? "Anda yang mengajukan. Menunggu Pemilik Platform lain." : "Menunggu Pemilik Platform."}</p>}
      {refusing ? (
        <form ref={form} method="post" className={s.fieldset} onSubmit={(e) => { e.preventDefault(); run("recovery-decide", { id, approve: false, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }, refresh); }}>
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
              onConfirm={() => run("recovery-decide", { id, approve: true }, (d) => { setBusy(false); setLink(String(d.link)); onApproved(); })}
            />
          )}
          {owner && (decides || state === "wanted") && <button type="button" className={s.dangerQuiet} aria-disabled={busy} onClick={() => setRefusing(true)}>Tolak</button>}
          {state !== "wanted" && (mine || (owner && state === "open")) && (
            <ConfirmButton
              label={state === "open" ? "Matikan Tautan" : "Tarik Permintaan"}
              question={state === "open" ? `Matikan tautan untuk ${person}? Tautan yang sudah diberikan tidak bisa dipakai lagi.` : `Tarik permintaan untuk ${person}?`}
              busy={busy}
              onConfirm={() => run("recovery-cancel", { id }, refresh)}
            />
          )}
        </div>
      )}
    </>
  );
}

export function ReviewButton({ id, person }: { id: string; person: string }) {
  const { busy, run, refresh, alert } = usePostHere();
  return (
    <>
      {alert}
      <ConfirmButton label="Tandai Ditinjau" tone="plain" question={`Pemulihan akses ${person} sesuai dan tidak ada yang janggal?`} busy={busy} onConfirm={() => run("recovery-review", { id }, refresh)} />
    </>
  );
}
