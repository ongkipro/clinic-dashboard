"use client";
// Konsol Vendor › Audit Vendor CSV export button (RATE-5, UX-47; T-129 + HYG-024): the period and clinic the page has applied.
// Posts exact application/json to /vendor/api/console/audit-export and shows UI-5 step-up / quota / limit states.
import { Download } from "lucide-react";
import { useState } from "react";
import s from "../_lib/console.module.css";

const COPY: Record<string, string> = {
  totp_not_verified: "Verifikasi dua langkah Anda sudah lebih dari 10 menit. Keluar lalu masuk kembali untuk melanjutkan.",
  role_not_held: "Peran Anda tidak mengizinkan mengunduh catatan aktivitas.",
  ip_not_allowed: "Unduhan hanya bisa dari jaringan kantor KlinikMu.",
  rate_limited: "Batas ekspor 5 kali per 5 menit tercapai. Tunggu beberapa menit lalu coba lagi.",
  row_limit_exceeded: "Jumlah baris melebihi batas 10.000 baris. Persempit rentang tanggal atau pilih satu klinik.",
  invalid_range: "Tanggal mulai tidak boleh lebih akhir dari tanggal selesai.",
  ERR_INVALID_INPUT: "Periksa format tanggal mulai dan tanggal selesai.",
  ERR_RATE_LIMITED: "Batas ekspor 5 kali per 5 menit tercapai. Tunggu beberapa menit lalu coba lagi.",
  ERR_LIMIT_EXCEEDED: "Jumlah baris melebihi batas 10.000 baris. Persempit rentang tanggal atau pilih satu klinik.",
  ERR_UNAUTHENTICATED: "Sesi Anda berakhir. Masuk kembali.",
};

export function AuditExportForm({ tenantId, from = null, to = null }: { tenantId: string | null; from?: string | null; to?: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    if (from && to && from > to) {
      setError(COPY.invalid_range);
      return;
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        ...(tenantId ? { tenantId } : {}),
        ...(from ? { from: `${from}T00:00:00+07:00` } : {}),
        ...(to ? { to: `${to}T23:59:59.999999+07:00` } : {}),
      };
      const res = await fetch("/vendor/api/console/audit-export", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        setError(COPY[String(data.reason)] ?? COPY[String(data.code)] ?? "Unduhan tidak dapat diproses. Coba Lagi.");
        return;
      }
      const csv = await res.text();
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = "catatan-aktivitas.csv";
        a.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      setNotice("Berkas catatan-aktivitas.csv diunduh.");
    } catch {
      setError("Koneksi terputus. Coba Lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    // `contents`: the button and the message are items of the page's title row; a message takes its own line, so the button never moves.
    <form method="post" className="contents" onSubmit={onSubmit} aria-label="Unduh CSV catatan aktivitas">
      <button type="submit" className={s.plain} aria-disabled={busy} aria-busy={busy}>
        <Download aria-hidden="true" className="size-4 shrink-0" />
        {busy ? "Menyiapkan CSV…" : "Unduh CSV"}
      </button>
      {error ? <p className={`${s.alert} basis-full`} role="alert">{error}</p> : null}
      {notice ? <p className={`${s.notice} basis-full`} role="status">{notice}</p> : null}
    </form>
  );
}
