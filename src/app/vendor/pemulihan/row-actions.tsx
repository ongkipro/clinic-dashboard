"use client";
// What a reader can do with one recovery: check it (a clinic's wish), approve or refuse, withdraw, review after use. The link stands in the answer of
// the approval only: the card says "Tautan aktif" itself, nothing refreshes for it, and other rows save without a reload. The database decides again who may.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Field } from "../../../components/ui/field";
import { Button, buttonVariants } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { StatusBadge } from "../../../components/ui/status-badge";
import { type RecoveryState, STATE } from "../../../modules/vendor/recovery/labels";
import { ConfirmButton } from "../_lib/confirm-button";
import { LinkBox } from "../_lib/link-box";
import { usePostHere } from "../_lib/use-post";

const ACTIONS = "flex min-w-0 flex-wrap items-center gap-2";
type Row = { id: string; state: RecoveryState; person: string; vendor: boolean; mine: boolean; owner: boolean; approvers: number };

/** One running recovery. `children`: its facts, drawn by the server. */
export function RecoveryCard({ where, self, children, ...row }: Row & { where: string; self: boolean; children: React.ReactNode }) {
  const [approved, setApproved] = useState(false);
  const state = approved && row.state === "checked" ? "open" : row.state;
  return (
    <li className="group/rec grid min-w-0 gap-3 py-4 first:pt-0 last:pb-0" data-recovery={row.id} data-state={state}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_9rem]">
          <p className="m-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{row.person}</p>
          <p className={FIELD_HINT}>{where}</p>
        </div>
        <StatusBadge tone={STATE[state].tone}>{STATE[state].label}</StatusBadge>
      </div>
      {children}
      {self ? <p className={FIELD_HINT}>Ini akun Anda sendiri. Orang lain yang mengurusnya.</p> : <RowActions {...row} state={state} onApproved={() => setApproved(true)} />}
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
      {state === "checked" && !decides && <p className={FIELD_HINT}>{owner ? "Anda yang mengajukan. Menunggu Pemilik Platform lain." : "Menunggu Pemilik Platform."}</p>}
      {refusing ? (
        <form ref={form} method="post" className="grid min-w-0 gap-3" onSubmit={(e) => { e.preventDefault(); run("recovery-decide", { id, approve: false, reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }, refresh); }}>
          <Field id={`tolak-${id}`} label="Alasan menolak">
            {(c) => <FormInput {...c} name="reason" minLength={3} maxLength={300} placeholder="Contoh: Nama di KTP berbeda dengan kontrak" required autoFocus />}
          </Field>
          <div className={`${ACTIONS} justify-end`}>
            <Button type="button" variant="outline" onClick={() => setRefusing(false)}>Batal</Button>
            <Button type="submit" variant="destructive" aria-disabled={busy} aria-busy={busy}>{busy ? "Menyimpan…" : "Tolak Permintaan"}</Button>
          </div>
        </form>
      ) : (
        <div className={ACTIONS}>
          {state === "wanted" && <Link prefetch={false} className={`${buttonVariants()} no-underline`} href={`/vendor/pemulihan/ajukan?permintaan=${id}`}>Periksa Orangnya</Link>}
          {decides && approvers > 1 && (
            <ConfirmButton
              label="Setujui dan Buat Tautan"
              tone="primary"
              question={`Buka kembali akses ${person}? Saat tautan dipakai, kata sandi dan autentikator lama hilang dan semua sesinya berakhir${vendor ? "" : ". Owner dan Admin Pusat di setiap kliniknya diberi tahu"}.`}
              busy={busy}
              onConfirm={() => run("recovery-decide", { id, approve: true }, (d) => { setBusy(false); setLink(String(d.link)); onApproved(); })}
            />
          )}
          {owner && (decides || state === "wanted") && <Button type="button" variant="outline" className="text-destructive hover:bg-danger-soft" aria-disabled={busy} onClick={() => setRefusing(true)}>Tolak</Button>}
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
      <ConfirmButton label="Tandai Ditinjau" tone="plain" dialog question={`Pemulihan akses ${person} sesuai dan tidak ada yang janggal?`} busy={busy} onConfirm={() => run("recovery-review", { id }, refresh)} />
    </>
  );
}
