"use client";
// Nama Badan Usaha of a clinic (0554): the name on its receipts, letters and KlinikMu bills, how to correct it, and the names it had before.
// Before the first bill one person changes it at once; afterwards another Pemilik Platform approves.
import { useState } from "react";
import { legalName, legalNameFault, legalNameOk } from "../../../../modules/vendor/tenants/legal-name";
import type { NameChange } from "../../../../modules/vendor/tenants/names";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { ConfirmButton } from "../../_lib/confirm-button";
import { usePost } from "../../_lib/use-post";
import s from "../../_lib/console.module.css";

type Row = NameChange & { at: string; decidedAt: string | null };
const STATE: Record<NameChange["state"], { label: string; tone: StatusTone }> = {
  pending: { label: "Menunggu persetujuan", tone: "warning" }, applied: { label: "Diterapkan", tone: "success" },
  rejected: { label: "Ditolak", tone: "danger" }, cancelled: { label: "Dibatalkan", tone: "neutral" },
};

export function ClinicNameSection({ tenantId, name, closed, billed, roles, rows }: {
  tenantId: string; name: string; closed: boolean; billed: boolean; roles: string[]; rows: Row[];
}) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const { busy, run, setError, alert } = usePost();
  const po = roles.includes("platform_owner");
  const pending = rows.some((r) => r.state === "pending");
  const may = !closed && !pending && (po || roles.includes("onboarding"));
  return (
    <section className={s.section} aria-labelledby="nama">
      <div className={s.header}>
        <h2 id="nama" className={s.sectionTitle}>Nama badan usaha</h2>
        {may && !open && <button type="button" className={s.plain} onClick={() => setOpen(true)}>Ubah Nama</button>}
      </div>
      {!open && <div className={s.box}><p className={s.boxText}>{name}</p><p className={s.boxMuted}>Tercetak di struk, surat, dan tagihan server klinik.</p></div>}
      {!open && alert}
      {open && (
        <form
          method="post"
          noValidate
          className={s.fieldset}
          aria-labelledby="nama"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const to = legalName(String(f.get("name") ?? ""));
            const reason = String(f.get("reason") ?? "").trim();
            if (!legalNameOk(to)) return setError(legalNameFault(to));
            if (to === name) return setError("Nama ini sama dengan yang tersimpan.");
            if (reason.length < 10) return setError("Tulis alasannya, paling sedikit 10 huruf.");
            run("clinic-name-change", { tenantId, seen: name, name: to, reason });
          }}
        >
          <p className={s.boxText}>{billed ? "Klinik ini sudah punya tagihan server. Nama berubah setelah Pemilik Platform lain menyetujui. Tagihan yang sudah terbit tetap memakai nama lama."
            : "Klinik ini belum punya tagihan server, jadi nama langsung berubah. Struk dan surat yang sudah dicetak tidak ikut berubah."}</p>
          <div className={s.field}>
            <label className={s.label} htmlFor="nama-baru">Nama baru</label>
            <input className={s.input} id="nama-baru" name="name" maxLength={160} defaultValue={name} placeholder="Contoh: PT Klinik Cantik Sejahtera" autoComplete="off" required autoFocus aria-describedby="nama-bantu" />
            <p className={s.help} id="nama-bantu">Sesuai akta pendirian, diawali PT, CV, Koperasi, Yayasan, Perum atau Persero.</p>
          </div>
          <div className={s.field}>
            <label className={s.label} htmlFor="nama-alasan">Alasan</label>
            <input className={s.input} id="nama-alasan" name="reason" minLength={10} maxLength={500} placeholder="Contoh: Salah ketik saat klinik ditambahkan" required />
          </div>
          {alert}
          <div className={s.actions}>
            <button type="button" className={s.plain} onClick={() => { setOpen(false); setError(undefined); }}>Batal</button>
            <button type="submit" className={s.primary} aria-disabled={busy} aria-busy={busy}>{billed ? "Kirim Pengajuan" : "Simpan Nama"}</button>
          </div>
        </form>
      )}
      {rows.length > 0 && (
        <ul className={s.cardsAlways} aria-label="Riwayat nama klinik">
          {rows.map((r) => (
            <li key={r.id} className={s.card} data-name-change={r.state}>
              <div className={s.header}>
                <p className={s.cardTitle}>{r.new_name}</p>
                <StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>
              </div>
              <dl className={s.pairs}>
                <div><dt>Nama sebelumnya</dt><dd>{r.old_name}</dd></div>
                <div><dt>Alasan</dt><dd>{r.reason}</dd></div>
                <div><dt>{r.state === "applied" && !r.decided_by ? "Diubah" : "Diajukan"}</dt><dd>{r.requested_by ?? "Tidak tercatat"} · {r.at}</dd></div>
                {r.decided_by && <div><dt>Diputuskan</dt><dd>{r.decided_by} · {r.decidedAt}{r.decision_reason ? ` · ${r.decision_reason}` : ""}</dd></div>}
              </dl>
              {r.state === "pending" && po && !r.mine && (
                <div className={s.fieldset}>
                  <div className={s.field}>
                    <label className={s.label} htmlFor="nama-putusan">Alasan keputusan (wajib bila menolak)</label>
                    <input className={s.input} id="nama-putusan" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Tulis alasan" />
                  </div>
                  <div className={s.actions}>
                    <ConfirmButton label="Setujui" tone="primary" busy={busy}
                      question={`Setujui nama ${r.new_name}? Nama di struk, surat, dan tagihan berikutnya langsung berubah, dan Owner klinik mendapat pemberitahuan.`}
                      onConfirm={() => run("clinic-name-decide", { changeId: r.id, approve: true, reason: why.trim() })} />
                    <ConfirmButton label="Tolak" busy={busy} question="Tolak perubahan nama ini? Nama klinik tetap seperti sekarang."
                      check={() => (why.trim().length < 3 ? (setError("Tulis alasan penolakan."), false) : true)}
                      onConfirm={() => run("clinic-name-decide", { changeId: r.id, approve: false, reason: why.trim() })} />
                  </div>
                </div>
              )}
              {r.state === "pending" && r.mine && <ConfirmButton label="Batalkan Pengajuan" question="Batalkan perubahan nama ini?" busy={busy} onConfirm={() => run("clinic-name-cancel", { changeId: r.id })} />}
              {r.state === "pending" && !po && !r.mine && <p className={s.boxMuted}>Menunggu Pemilik Platform.</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
