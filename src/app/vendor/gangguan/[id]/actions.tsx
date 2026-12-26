"use client";
// The writes on one notice: publish or discard a draft, add news or close, and the personal-data record of a gangguan.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormDateTimePicker } from "../../../../components/ui/form-time";
import { NativeSelect } from "../../../../components/ui/native-select";
import { KIND_LABEL, type NoticeKind, type NoticeState, OPEN_STATES, STATE, TOLD_HOW } from "../../../../modules/vendor/notices/labels";
import { ConfirmButton } from "../../_lib/confirm-button";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";
import { wib } from "../notice-form";

function useSend(id: string) {
  const router = useRouter();
  const [sending, setBusy] = useState(false);
  const [opening, start] = useTransition(); // busy until the new state is on the page: a press in between was refused as an old view
  const busy = sending || opening;
  const [error, setError] = useState<string>();
  async function send(action: string, body: object, done: string) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post(action, { id, ...body });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    start(() => {
      router.push(`/vendor/gangguan/${id}?ok=${done}`);
      router.refresh();
    });
  }
  return { busy, send, setError, alert: error && <p className={s.alert} role="alert">{error}</p> };
}

export function DraftActions({ id, version, kind, started, audience, mayPublish }: { id: string; version: number; kind: NoticeKind; started: boolean; audience: string; mayPublish: boolean }) {
  const { busy, send, alert } = useSend(id);
  const [state, setState] = useState<NoticeState>(kind === "maintenance" && started ? "running" : OPEN_STATES[kind][0]);
  const choices = kind === "maintenance" && !started ? OPEN_STATES[kind].slice(0, 1) : OPEN_STATES[kind];
  return (
    <section className={s.section} aria-labelledby="terbit">
      <h2 id="terbit" className={s.sectionTitle}>Terbitkan</h2>
      {mayPublish ? (
        <>
          <p className={s.boxMuted}>{`Setelah terbit, isinya tidak bisa diubah. Yang bisa ditambah hanya kabar baru.`}</p>
          {choices.length > 1 && (
            <div className={s.field}>
              <label className={s.label} htmlFor="status-awal">Status saat terbit</label>
              <NativeSelect id="status-awal" value={state} onChange={(e) => setState(e.target.value as NoticeState)}>{choices.map((x) => <option key={x} value={x}>{STATE[x].label}</option>)}</NativeSelect>
            </div>
          )}
        </>
      ) : <p className={s.boxMuted}>Untuk semua klinik. Pemilik Platform yang menerbitkannya; draf ini sudah masuk daftar tugasnya.</p>}
      {alert}
      <div className={s.actions}>
        <ConfirmButton label="Buang Draf" question="Buang draf ini? Klinik belum pernah membacanya." busy={busy} onConfirm={() => void send("notice-update", { version, state: "withdrawn", body: "" }, "tarik")} />
        {mayPublish && <ConfirmButton label="Terbitkan" tone="primary" question={`Terbitkan ${KIND_LABEL[kind].toLowerCase()} ini untuk ${audience}? Semua staf klinik itu langsung melihatnya.`} busy={busy}
          onConfirm={() => void send("notice-update", { version, state, body: "" }, "terbit")} />}
      </div>
    </section>
  );
}

export function NewsForm({ id, version, kind, state, started, ends }: { id: string; version: number; kind: NoticeKind; state: NoticeState; started: boolean; ends: string }) {
  const { busy, send, setError, alert } = useSend(id);
  const [next, setNext] = useState<NoticeState>(state);
  const [body, setBody] = useState("");
  const [end, setEnd] = useState(ends);
  const closing = next === "done" || next === "withdrawn";
  const choices: NoticeState[] = [...(state === "running" ? (["running"] as NoticeState[]) : OPEN_STATES[kind].filter((x) => started || x !== "running")), "done", "withdrawn"];
  const ready = () => (body.trim().length >= 3 ? true : (setError(closing ? "Tulis bagaimana ini berakhir." : "Tulis kabar untuk klinik."), false));
  const submit = () => void send("notice-update", { version, state: next, body: body.trim(), endsAt: !closing && end && end !== ends ? wib(end) : null }, next === "done" ? "tutup" : next === "withdrawn" ? "tarik" : "kabar");
  return (
    <section className={s.section} aria-labelledby="kabar">
      <h2 id="kabar" className={`${s.sectionTitle} scroll-mt-20`}>Tambah kabar</h2>
      <div className={s.row2}>
        <div className={s.field}>
          <label className={s.label} htmlFor="status-baru">Status</label>
          <NativeSelect id="status-baru" value={next} onChange={(e) => setNext(e.target.value as NoticeState)}>
            {choices.map((x) => <option key={x} value={x}>{x === "withdrawn" ? "Ditarik karena keliru" : STATE[x].label}</option>)}
          </NativeSelect>
        </div>
        {!closing && (
          <div className={s.field}>
            <label className={s.label} htmlFor="selesai-baru">{kind === "incident" ? "Perkiraan selesai (WIB)" : "Selesai (WIB)"}</label>
            <FormDateTimePicker id="selesai-baru" name="selesai-baru" value={end} onValueChange={setEnd} />
          </div>
        )}
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="isi-kabar">{closing ? "Catatan penutup" : "Kabar untuk klinik"}</label>
        <textarea id="isi-kabar" className={s.input} rows={3} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} aria-describedby="isi-kabar-bantu"
          placeholder={closing ? "Contoh: Pesan WhatsApp sudah terkirim normal sejak pukul 14.10." : "Contoh: Penyebabnya sudah ditemukan, sedang diperbaiki."} />
        <p className={s.help} id="isi-kabar-bantu">{closing ? "Tersimpan di riwayat. Baris di aplikasi klinik langsung hilang. Jangan menulis data pasien." : "Dibaca klinik sebagai kabar terbaru. Jangan menulis data pasien."}</p>
      </div>
      {alert}
      <div className={s.actions}>
        {closing ? <ConfirmButton key={next} label={next === "done" ? "Tutup sebagai Selesai" : "Tarik"} tone={next === "done" ? "primary" : "danger"} busy={busy} check={ready} onConfirm={submit}
          question={next === "done" ? "Tutup kabar ini? Baris di aplikasi klinik hilang dan tidak bisa dibuka lagi." : "Tarik kabar ini? Baris di aplikasi klinik hilang. Riwayatnya tetap tersimpan."} />
          : <button type="button" className={s.primary} aria-disabled={busy} aria-busy={busy} onClick={() => { if (!busy && ready()) submit(); }}>{busy ? "Menyimpan…" : "Simpan Kabar"}</button>}
      </div>
    </section>
  );
}

export function DataRecordForm({ id, version, now, value }: { id: string; version: number; now: string; value: { personal: boolean | null; known: string; told: string; how: string; to: string } }) {
  const { busy, send, setError, alert } = useSend(id);
  const [open, setOpen] = useState(value.personal === null);
  const [personal, setPersonal] = useState<boolean | null>(value.personal);
  const [known, setKnown] = useState(value.known || now);
  const [told, setTold] = useState(value.told !== "");
  const [toldAt, setToldAt] = useState(value.told || now);
  if (!open) return <div className={s.actions}><button type="button" className={s.plain} onClick={() => setOpen(true)}>{value.personal && !value.told ? "Catat Klinik Dikabari" : "Ubah Catatan"}</button></div>;
  return (
    <form method="post" className="grid min-w-0 gap-4" aria-label="Catatan data pribadi" onSubmit={(e) => {
      e.preventDefault();
      if (personal === null) return setError("Pilih ya atau tidak.");
      const f = new FormData(e.currentTarget);
      void send("notice-incident", personal ? { version, personal, knownAt: wib(known), ...(told ? { toldAt: wib(toldAt), toldHow: String(f.get("how") ?? ""), toldTo: String(f.get("to") ?? "").trim() } : {}) } : { version, personal }, "data");
    }}>
      <fieldset className={s.fieldset}>
        <legend className={s.label}>Menyangkut data pribadi?</legend>
        <label className={s.check}><input type="radio" name="personal" checked={personal === false} onChange={() => setPersonal(false)} />Tidak</label>
        <label className={s.check}><input type="radio" name="personal" checked={personal === true} onChange={() => setPersonal(true)} />Ya, ada data pribadi yang terbuka, hilang, atau berubah</label>
      </fieldset>
      {personal && (
        <>
          <div className={s.field}>
            <label className={s.label} htmlFor="tahu">KlinikMu mengetahuinya (WIB)</label>
            <FormDateTimePicker id="tahu" name="tahu" value={known} onValueChange={setKnown} max={now} required />
          </div>
          <label className={s.check}><input type="checkbox" checked={told} onChange={(e) => setTold(e.target.checked)} />Klinik sudah dikabari</label>
          {told && (
            <>
              <div className={s.field}>
                <label className={s.label} htmlFor="dikabari">Dikabari pada (WIB)</label>
                <FormDateTimePicker id="dikabari" name="dikabari" value={toldAt} onValueChange={setToldAt} max={now} required />
              </div>
              <div className={s.field}>
                <label className={s.label} htmlFor="lewat">Lewat</label>
                <NativeSelect id="lewat" name="how" defaultValue={value.how}>{Object.entries(TOLD_HOW).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</NativeSelect>
              </div>
              <div className={s.field}>
                <label className={s.label} htmlFor="kepada">Kepada</label>
                <input id="kepada" name="to" className={s.input} defaultValue={value.to} minLength={3} maxLength={200} required placeholder="Contoh: Owner dan penanggung jawab klinik" />
                <p className={s.help}>Jabatannya cukup. Jangan menulis data pasien.</p>
              </div>
            </>
          )}
        </>
      )}
      {alert}
      <div className={s.actions}>
        {value.personal !== null && <button type="button" className={s.plain} onClick={() => setOpen(false)}>Batal</button>}
        <button type="submit" className={s.primary} aria-disabled={busy} aria-busy={busy}>{busy ? "Menyimpan…" : "Simpan Catatan"}</button>
      </div>
    </form>
  );
}
