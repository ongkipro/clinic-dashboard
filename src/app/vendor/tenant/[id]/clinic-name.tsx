"use client";
// Nama Badan Usaha of a clinic (0554): the name on its receipts, letters and KlinikMu bills, how to correct it, and the names it had before.
// Before the first bill one person changes it at once; afterwards another Pemilik Platform approves.
import { useState } from "react";
import { legalName, legalNameFault, legalNameOk } from "../../../../modules/vendor/tenants/legal-name";
import type { NameChange } from "../../../../modules/vendor/tenants/names";
import { Facts } from "../../../../components/templates/facts";
import { FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { ConfirmButton } from "../../_lib/confirm-button";
import { usePost } from "../../_lib/use-post";
import { ACTIONS, FORM, MUTED, ROWS, TEXT } from "../parts";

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
  // The name itself is the title of the page, so the card does not say it again.
  return (
    <FormSection id="nama" title="Nama badan usaha" description="Tercetak di struk, surat, dan tagihan server klinik." stacked={open || alert !== null || rows.length > 0}
      action={may && !open && <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>Ubah Nama</Button>}>
      {!open && alert}
      {open && (
        <form
          method="post"
          noValidate
          className={FORM}
          aria-label="Nama badan usaha"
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
          <p className={TEXT}>{billed ? "Klinik ini sudah punya tagihan server. Nama berubah setelah Pemilik Platform lain menyetujui. Tagihan yang sudah terbit tetap memakai nama lama."
            : "Klinik ini belum punya tagihan server, jadi nama langsung berubah. Struk dan surat yang sudah dicetak tidak ikut berubah."}</p>
          <Field id="nama-baru" label="Nama baru" help="Sesuai akta pendirian, diawali PT, CV, Koperasi, Yayasan, Perum atau Persero.">
            {(c) => <FormInput {...c} name="name" maxLength={160} defaultValue={name} placeholder="Contoh: PT Klinik Cantik Sejahtera" autoComplete="off" required autoFocus />}
          </Field>
          <Field id="nama-alasan" label="Alasan">
            {(c) => <FormInput {...c} name="reason" minLength={10} maxLength={500} placeholder="Contoh: Salah ketik saat klinik ditambahkan" required />}
          </Field>
          {alert}
          <div className={ACTIONS}>
            <Button type="button" variant="outline" onClick={() => { setOpen(false); setError(undefined); }}>Batal</Button>
            <Button type="submit" aria-disabled={busy} aria-busy={busy}>{billed ? "Kirim Pengajuan" : "Simpan Nama"}</Button>
          </div>
        </form>
      )}
      {rows.length > 0 && (
        <ul className={ROWS} aria-label="Riwayat nama klinik">
          {rows.map((r) => (
            <li key={r.id} className="grid min-w-0 gap-3" data-name-change={r.state}>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p className={`${TEXT} font-medium`}>{r.new_name}</p>
                <StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>
              </div>
              <Facts rows={[
                ["Nama sebelumnya", r.old_name],
                ["Alasan", r.reason],
                [r.state === "applied" && !r.decided_by ? "Diubah" : "Diajukan", `${r.requested_by ?? "Tidak tercatat"} · ${r.at}`],
                r.decided_by && ["Diputuskan", `${r.decided_by} · ${r.decidedAt}${r.decision_reason ? ` · ${r.decision_reason}` : ""}`],
              ]} />
              {r.state === "pending" && po && !r.mine && (
                <>
                  <Field id="nama-putusan" label="Alasan keputusan (wajib bila menolak)">
                    {(c) => <FormInput {...c} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Tulis alasan" />}
                  </Field>
                  <div className={ACTIONS}>
                    <ConfirmButton label="Setujui" tone="primary" busy={busy}
                      question={`Setujui nama ${r.new_name}? Nama di struk, surat, dan tagihan berikutnya langsung berubah, dan Owner klinik mendapat pemberitahuan.`}
                      onConfirm={() => run("clinic-name-decide", { changeId: r.id, approve: true, reason: why.trim() })} />
                    <ConfirmButton label="Tolak" busy={busy} question="Tolak perubahan nama ini? Nama klinik tetap seperti sekarang."
                      check={() => (why.trim().length < 3 ? (setError("Tulis alasan penolakan."), false) : true)}
                      onConfirm={() => run("clinic-name-decide", { changeId: r.id, approve: false, reason: why.trim() })} />
                  </div>
                </>
              )}
              {r.state === "pending" && r.mine && <div className={ACTIONS}><ConfirmButton label="Batalkan Pengajuan" question="Batalkan perubahan nama ini?" busy={busy} onConfirm={() => run("clinic-name-cancel", { changeId: r.id })} /></div>}
              {r.state === "pending" && !po && !r.mine && <p className={MUTED}>Menunggu Pemilik Platform.</p>}
            </li>
          ))}
        </ul>
      )}
    </FormSection>
  );
}
