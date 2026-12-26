"use client";
// Checklist cards with their edit form (UX-41), the read-only table once the checklist is locked, and Mulai Beroperasi (PR-59). Buttons appear only for
// roles that may use them; the database decides again and names a go-live blocker when it refuses.
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { NativeSelect } from "../../../../components/ui/native-select";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import type { ChecklistItem, OnboardingFacts } from "../../../../modules/vendor/checklist/checklist";
import { factLine, factMissing, ITEM_LABEL, moveNote, readMove, readTrained, trainedNote } from "../../../../modules/vendor/checklist/labels";
import { ConfirmButton } from "../../_lib/confirm-button";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

// UI-3: colour + symbol + word (StatusBadge), as on every other console page.
const STATUS: Record<ChecklistItem["status"], { label: string; badgeTone: StatusTone }> = {
  open: { label: "Belum selesai", badgeTone: "warning" },
  done: { label: "Selesai", badgeTone: "success" },
  not_applicable: { label: "Tidak dipakai", badgeTone: "neutral" },
};
const OPTIONAL = new Set(["payment_port", "waba", "satusehat", "data_move"]);
// q-privacy-1: chosen when the number is connected and hard to change later; the clinic's privacy page says the messages are kept in Indonesia.
// d-start: the console reads no clinic row (TEN-17), so the point says what to ask the Owner to show before it is ticked.
const HINT: Partial<Record<string, string>> = {
  branch_setup: "Minta Owner membuka Pengaturan, Cabang: alamat, jam buka, dan ruang sudah terisi.",
  staff_credentials: "Minta Owner membuka Staf: setiap dokter, perawat, dan apoteker sudah masuk dan izinnya sudah diperiksa.",
  catalog: "Minta Owner membuka Layanan: ada layanan aktif dengan harga dan staf yang boleh mengerjakan.",
  entity_tax: "Minta Owner membuka Pengaturan, Pajak: status PKP sudah dipilih.",
  money_settings: "Minta Owner membuka Pengaturan, Uang & Kasir: cara bayar yang dipakai sudah menyala.",
  waba: "Saat menghubungkan nomor klinik, pilih penyimpanan pesan di Indonesia. Tulis di catatan bahwa pilihannya sudah diperiksa.",
  payment_port: "Untuk klinik yang menerima QRIS atau VA lewat KlinikMu. Bila klinik tidak memakainya, pilih Tidak dipakai.",
  satusehat: "Untuk klinik yang mengirim data ke SATUSEHAT. Bila belum dipakai, pilih Tidak dipakai.",
  data_move: "Pasien, stok awal, dan sisa paket dari sistem lama. Klinik tetap bisa mulai tanpa bagian ini.",
  training: "Catat peran yang sudah dilatih. Klinik tetap bisa mulai tanpa bagian ini." };

export function ChecklistEditor(p: { tenantId: string; items: ChecklistItem[]; staff: { id: string; name: string }[]; label: string; facts: OnboardingFacts | null; roles?: string[] }) {
  return (
    <ul className={`${s.cards} ${s.cardsAlways} ${s.cardsFill}`} aria-label={p.label}>
      {p.items.map((i) => (
        <Row key={`${i.branch_id ?? "t"}:${i.item}`} tenantId={p.tenantId} item={i} staff={p.staff} facts={p.facts} roles={p.roles ?? []} />
      ))}
    </ul>
  );
}

// A locked checklist (after go-live): one table for the clinic and its branches; where the page is narrow, the same rows as one list.
// Penanggung jawab is a column only when someone was recorded.
export function ChecklistTable({ items }: { items: ChecklistItem[] }) {
  const owners = items.some((i) => i.owner);
  const rows = items.map((i) => ({
    key: `${i.branch_id ?? "t"}:${i.item}`, title: ITEM_LABEL[i.item] ?? i.item, branch: i.branch_id !== null, scope: i.branch_id ? (i.branch_name ?? i.branch_code) : "Seluruh klinik",
    badge: <StatusBadge tone={STATUS[i.status].badgeTone}>{STATUS[i.status].label}</StatusBadge>, owner: i.owner, note: i.note,
  }));
  return (
    <>
      <div className={s.tableWrap} role="region" aria-label="Daftar penyiapan" tabIndex={0}>
        <table className={s.table}>
          <caption className="sr-only">Daftar penyiapan</caption>
          <thead>
            <tr>
              <th scope="col">Bagian</th>
              <th scope="col">Berlaku untuk</th>
              <th scope="col">Status</th>
              {owners && <th scope="col">Penanggung jawab</th>}
              <th scope="col">Catatan</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.title}</th>
                <td>{r.scope}</td>
                <td className="whitespace-nowrap">{r.badge}</td>
                {owners && <td>{r.owner ?? "Tidak dicatat"}</td>}
                <td>{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className={`${s.facts} @min-[50rem]:hidden!`} aria-label="Daftar penyiapan">
        {rows.map((r) => (
          <li key={r.key} className={`${s.blockerRow} grid gap-1`}>
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <p className={s.cardTitle}>{r.title}</p>
              {r.badge}
            </div>
            {r.branch && <p className={s.boxMuted}>{r.scope}</p>}
            {r.owner && <p className={s.boxMuted}>Penanggung jawab: {r.owner}</p>}
            {r.note && <p className={s.boxMuted}>Catatan: {r.note}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}

type Mode = "edit" | "skip" | null;
function Row({ tenantId, item, staff, facts, roles }: { tenantId: string; item: ChecklistItem; staff: { id: string; name: string }[]; facts: OnboardingFacts | null; roles: string[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [back, setBack] = useState(false); // Batal gives the focus back to Ubah
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const st = STATUS[item.status];
  const id = `${item.branch_id ?? "t"}-${item.item}`;
  const title = ITEM_LABEL[item.item] ?? item.item;
  const found = facts && factLine(facts, item.item, item.branch_id);
  const missing = facts !== null && factMissing(facts, item.item, item.branch_id);
  const own = item.item === "data_move" || item.item === "training";
  // "Data cabang" exists once per branch, so the button and its form name the branch too.
  const what = `${title}${item.branch_id ? ` ${item.branch_name ?? item.branch_code}` : ""}`;
  async function save(status: ChecklistItem["status"], note: string, ownerId = item.owner_id) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post("checklist-set", { tenantId, branchId: item.branch_id, item: item.item, status, note: note.trim(), ownerId, seen: item.updated_at });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setMode(null);
    router.refresh();
  }
  const close = () => { setError(undefined); setBack(true); setMode(null); };
  const buttons = (label: string) => (
    <div className={s.actions}>
      <button type="button" className={s.plain} onClick={close}>Batal</button>
      <button type="submit" className={s.primary} aria-disabled={busy}>{label}</button>
    </div>
  );
  return (
    <li className={s.card} aria-busy={busy}>
      <p className={s.cardTitle}>{title}</p>
      <StatusBadge tone={st.badgeTone}>{st.label}</StatusBadge>
      {(item.owner || (item.status === "open" && !own)) && (
        <dl className={s.pairs}>
          <div>
            <dt>Penanggung jawab</dt>
            <dd>{item.owner ?? "Belum ditentukan"}</dd>
          </div>
        </dl>
      )}
      {found && (item.status === "done" && missing ? <p className={s.warnNotice}>Sudah dicentang, tetapi data klinik belum cocok: {found}.</p> : <p className={s.boxText}>{found}</p>)}
      {HINT[item.item] && (item.status === "open" || (item.item === "waba" && item.status === "done")) && <p className={s.boxMuted}>{HINT[item.item]}</p>}
      {item.note && <p className={s.boxMuted}>{own ? "" : item.status === "open" ? "Kendala: " : "Catatan: "}{item.note}</p>}
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      {mode === null && (
        <div className={s.actions}>
          {/* The clinic's own data already fits: one press, the person and the note stay as they are. */}
          {item.status === "open" && found && !missing && <button type="button" className={s.primary} aria-disabled={busy} aria-label={`Tandai Selesai ${what}`} onClick={() => save("done", item.note ?? "")}>Tandai Selesai</button>}
          <button type="button" className={s.plain} autoFocus={back} onClick={() => setMode("edit")} aria-label={`${own && item.status === "open" ? "Catat" : "Ubah"} ${what}`}>
            {own && item.status === "open" ? "Catat" : "Ubah"}
          </button>
          {item.status === "open" && OPTIONAL.has(item.item) && <button type="button" className={s.plain} onClick={() => setMode("skip")} aria-label={`Tidak Dipakai ${what}`}>{item.item === "data_move" ? "Tidak Ada Data Lama" : "Tidak Dipakai"}</button>}
        </div>
      )}
      {mode === "skip" && (
        <form method="post" className={s.fieldset} aria-label={`Tidak Dipakai ${what}`} onSubmit={(e) => { e.preventDefault(); void save("not_applicable", String(new FormData(e.currentTarget).get("note") ?? "")); }}>
          <div className={s.field}>
            <label className={s.label} htmlFor={`${id}-why`}>Alasan</label>
            <input className={s.input} id={`${id}-why`} name="note" defaultValue={item.item === "data_move" ? "Klinik baru, tidak ada data lama" : ""} placeholder="Contoh: klinik hanya menerima tunai dan kartu" minLength={3} maxLength={500} required autoFocus />
          </div>
          {buttons("Simpan")}
        </form>
      )}
      {mode === "edit" && item.item === "data_move" && <MoveForm id={id} what={what} note={item.note} send={(note) => save("done", note)}>{buttons("Tandai Selesai")}</MoveForm>}
      {mode === "edit" && item.item === "training" && (
        <TrainingForm what={what} note={item.note} roles={roles} send={(picked) => save(roles.every((r) => picked.includes(r)) ? "done" : "open", trainedNote(picked))}>{buttons("Simpan")}</TrainingForm>
      )}
      {mode === "edit" && !own && (
        <form
          method="post"
          className={s.fieldset}
          aria-label={`Ubah ${what}`}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void save(String(f.get("status") ?? "") as ChecklistItem["status"], String(f.get("note") ?? ""), String(f.get("owner") ?? "") || null);
          }}
        >
          <div className={s.field}>
            <label className={s.label} htmlFor={`${id}-status`}>
              Status
            </label>
            <NativeSelect id={`${id}-status`} name="status" defaultValue={item.status} autoFocus>
              <option value="open">Belum selesai</option>
              <option value="done">Selesai</option>
              {OPTIONAL.has(item.item) && <option value="not_applicable">Tidak dipakai klinik ini</option>}
            </NativeSelect>
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor={`${id}-owner`}>
              Penanggung jawab
            </label>
            <NativeSelect id={`${id}-owner`} name="owner" defaultValue={item.owner_id ?? ""}>
              <option value="">Belum ditentukan</option>
              {staff.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor={`${id}-note`}>
              Kendala atau catatan
            </label>
            <textarea className={s.input} id={`${id}-note`} name="note" rows={2} maxLength={500} defaultValue={item.note ?? ""} placeholder="Tulis kendala atau catatan" aria-describedby={OPTIONAL.has(item.item) ? `${id}-help` : undefined} />
            {OPTIONAL.has(item.item) && (
              <p className={s.help} id={`${id}-help`}>
                &quot;Tidak dipakai&quot; butuh alasan, 3 sampai 500 huruf.
              </p>
            )}
          </div>
          {buttons("Simpan")}
        </form>
      )}
    </li>
  );
}

// AU-growth-vendor-21. The files themselves go in at the clinic (Impor Pasien, Impor Stok Awal); here stands which one it was and who looked at the result.
function MoveForm({ id, what, note, send, children }: { id: string; what: string; note: string | null; send: (note: string) => void; children: React.ReactNode }) {
  const was = readMove(note);
  return (
    <form method="post" className={s.fieldset} aria-label={`Catat ${what}`} onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      send(moveNote({ file: String(f.get("file") ?? ""), rows: String(f.get("rows") ?? ""), by: String(f.get("by") ?? "") }));
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-file`}>Berkas yang dipindahkan</label>
        <input className={s.input} id={`${id}-file`} name="file" defaultValue={was.file} placeholder="Contoh: pasien-lama.xlsx dan stok-awal.xlsx" pattern=".*\S.*" maxLength={200} required autoFocus />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-rows`}>Jumlah baris yang masuk</label>
        <input className={s.input} id={`${id}-rows`} name="rows" type="number" inputMode="numeric" min={1} max={9999999} step={1} defaultValue={was.rows} placeholder="Contoh: 1240" required />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-by`}>Diperiksa oleh, di klinik</label>
        <input className={s.input} id={`${id}-by`} name="by" defaultValue={was.by} placeholder="Contoh: Owner bersama Admin Pusat" pattern=".*\S.*" maxLength={120} required />
      </div>
      {children}
    </form>
  );
}
function TrainingForm({ what, note, roles, send, children }: { what: string; note: string | null; roles: string[]; send: (picked: string[]) => void; children: React.ReactNode }) {
  const was = readTrained(note);
  return (
    <form method="post" className={s.fieldset} aria-label={`Catat ${what}`} onSubmit={(e) => { e.preventDefault(); send(new FormData(e.currentTarget).getAll("role").map(String)); }}>
      <fieldset className={s.fieldset}>
        <legend className={s.label}>Peran yang sudah dilatih</legend>
        <div className={s.checkGrid}>
          {roles.map((r) => <label key={r} className={s.check}><input type="checkbox" name="role" value={r} defaultChecked={was.includes(r)} />{r}</label>)}
        </div>
      </fieldset>
      <p className={s.help}>Bagian ini selesai setelah semua peran di klinik dilatih.</p>
      {children}
    </form>
  );
}

export function GoLive({ tenantId, ready, left = [] }: { tenantId: string; ready: boolean; left?: string[] }) {
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!ready) {
    return (
      <button type="button" className={s.primary} aria-disabled="true" aria-describedby="golive">
        Mulai Beroperasi
      </button>
    );
  }
  // Opens the clinic and starts its bill, and nothing takes it back: asked first, never by Enter in the note.
  async function open() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post("tenant-advance", { tenantId, to: "live", reason: String(new FormData(form.current!).get("reason") ?? "").trim() });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    window.location.reload();
  }
  return (
    <form ref={form} method="post" className={s.fieldset} onSubmit={(e) => e.preventDefault()}>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      <div className={s.field}>
        <label className={s.label} htmlFor="golive-reason">
          Catatan
        </label>
        <input className={s.input} id="golive-reason" name="reason" defaultValue="Penyiapan lengkap, klinik siap melayani" placeholder="Tulis catatan kesiapan klinik" minLength={10} maxLength={500} required />
      </div>
      <ConfirmButton
        label="Mulai Beroperasi"
        tone="primary"
        busy={busy}
        check={() => form.current!.reportValidity()}
        question={`${left.length > 0 ? `${left.join(" dan ")} belum selesai dan tidak bisa dicatat lagi setelah ini. ` : ""}Mulai beroperasi? Klinik langsung dapat melayani pasien dan tagihannya dihitung mulai hari ini. Ini tidak dapat dibatalkan.`}
        onConfirm={open}
      />
    </form>
  );
}
