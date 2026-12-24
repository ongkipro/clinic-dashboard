"use client";
// Checklist cards with their edit form (UX-41), the read-only table once the checklist is locked, and Mulai Beroperasi (PR-59). Buttons appear only for
// roles that may use them; the database decides again and names a go-live blocker when it refuses.
import { useState } from "react";
import { NativeSelect } from "../../../../components/ui/native-select";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import type { ChecklistItem } from "../../../../modules/vendor/checklist/checklist";
import { ITEM_LABEL } from "../../../../modules/vendor/checklist/labels";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

// UI-3: colour + symbol + word (StatusBadge), as on every other console page.
const STATUS: Record<ChecklistItem["status"], { label: string; badgeTone: StatusTone }> = {
  open: { label: "Belum selesai", badgeTone: "warning" },
  done: { label: "Selesai", badgeTone: "success" },
  not_applicable: { label: "Tidak dipakai", badgeTone: "neutral" },
};
const OPTIONAL = new Set(["payment_port", "waba", "satusehat"]);
// q-privacy-1: chosen when the number is connected and hard to change later; the clinic's privacy page says the messages are kept in Indonesia.
const HINT: Partial<Record<string, string>> = { waba: "Saat menghubungkan nomor klinik, pilih penyimpanan pesan di Indonesia. Tulis di catatan bahwa pilihannya sudah diperiksa." };

export function ChecklistEditor(p: { tenantId: string; items: ChecklistItem[]; staff: { id: string; name: string }[]; label: string }) {
  return (
    <ul className={`${s.cards} ${s.cardsAlways} ${s.cardsFill}`} aria-label={p.label}>
      {p.items.map((i) => (
        <Row key={`${i.branch_id ?? "t"}:${i.item}`} tenantId={p.tenantId} item={i} staff={p.staff} />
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
      <div className={s.tableWrap} role="region" aria-label="Ceklis onboarding" tabIndex={0}>
        <table className={s.table}>
          <caption className="sr-only">Ceklis onboarding</caption>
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
      <ul className={`${s.facts} @min-[50rem]:hidden!`} aria-label="Ceklis onboarding">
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

function Row({ tenantId, item, staff }: { tenantId: string; item: ChecklistItem; staff: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [back, setBack] = useState(false); // Batal gives the focus back to Ubah
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const st = STATUS[item.status];
  const id = `${item.branch_id ?? "t"}-${item.item}`;
  const title = ITEM_LABEL[item.item] ?? item.item;
  // "Data cabang" exists once per branch, so the button and its form name the branch too.
  const change = `Ubah ${title}${item.branch_id ? ` ${item.branch_name ?? item.branch_code}` : ""}`;
  return (
    <li className={s.card}>
      <p className={s.cardTitle}>{title}</p>
      <StatusBadge tone={st.badgeTone}>{st.label}</StatusBadge>
      {(item.owner || item.status === "open") && (
        <dl className={s.pairs}>
          <div>
            <dt>Penanggung jawab</dt>
            <dd>{item.owner ?? "Belum ditentukan"}</dd>
          </div>
        </dl>
      )}
      {HINT[item.item] && item.status !== "not_applicable" && <p className={s.boxMuted}>{HINT[item.item]}</p>}
      {item.note && <p className={s.boxMuted}>{item.status === "open" ? "Kendala: " : "Catatan: "}{item.note}</p>}
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      {!open && (
        <div className={s.actions}>
          <button type="button" className={s.plain} autoFocus={back} onClick={() => setOpen(true)} aria-label={change}>
            Ubah
          </button>
        </div>
      )}
      {open && (
        <form
          method="post"
          className={s.fieldset}
          aria-label={change}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const f = new FormData(e.currentTarget);
            setBusy(true);
            setError(undefined);
            const r = await post("checklist-set", {
              tenantId, branchId: item.branch_id, item: item.item,
              status: String(f.get("status") ?? ""), note: String(f.get("note") ?? "").trim(), ownerId: String(f.get("owner") ?? "") || null,
            });
            setBusy(false);
            if (!r.ok) return setError(r.message);
            window.location.reload();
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
                &quot;Tidak dipakai&quot; butuh alasan (3–500 karakter).
              </p>
            )}
          </div>
          <div className={s.actions}>
            <button type="submit" className={s.primary} aria-disabled={busy}>
              Simpan
            </button>
            <button type="button" className={s.plain} onClick={() => { setError(undefined); setBack(true); setOpen(false); }}>
              Batal
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

export function GoLive({ tenantId, ready }: { tenantId: string; ready: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!ready) {
    return (
      <button type="button" className={s.primary} aria-disabled="true" aria-describedby="golive">
        Mulai Beroperasi
      </button>
    );
  }
  return (
    <form
      method="post"
      className={s.fieldset}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(undefined);
        const r = await post("tenant-advance", { tenantId, to: "live", reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() });
        setBusy(false);
        if (!r.ok) return setError(r.message);
        window.location.reload();
      }}
    >
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      <div className={s.field}>
        <label className={s.label} htmlFor="golive-reason">
          Catatan
        </label>
        <input className={s.input} id="golive-reason" name="reason" defaultValue="Ceklis onboarding lengkap, klinik siap melayani" placeholder="Tulis catatan kesiapan klinik" minLength={10} maxLength={500} required />
      </div>
      <button type="submit" className={s.primary} aria-disabled={busy}>
        Mulai Beroperasi
      </button>
    </form>
  );
}
