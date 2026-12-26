"use client";
// One choice and one button. The answer is one per visit in the database, so a second press after a lost connection is safe.
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "../../../../../components/ui/button";
import { FormSegmented } from "../../../../../components/ui/form-segmented";
import { button, Say } from "../../[token]/otp-flow";

const SCORES = ["1", "2", "3", "4", "5"].map((x) => ({ value: x, label: x }));

export function ScoreForm({ token }: { token: string }) {
  const router = useRouter();
  const [score, setScore] = useState("");
  const [error, setError] = useState<string>();
  const [busy, start] = useTransition();
  return (
    <form method="post" className="grid gap-4" onSubmit={(e) => {
      e.preventDefault();
      if (busy) return;
      if (!score) return setError("Pilih dulu nilainya, 1 sampai 5.");
      start(async () => {
        const r = await fetch("/api/v1/public/aftercare/nilai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, score: Number(score) }) })
          .then((x) => x.json() as Promise<{ ok: boolean; error?: string }>).catch(() => ({ ok: false, error: "Koneksi terputus. Coba lagi." }));
        setError(r.ok ? undefined : r.error ?? "Belum terkirim. Coba lagi.");
        if (r.ok) router.refresh();
      });
    }}>
      <Say error={error} />
      <div className="grid gap-1">
        <FormSegmented className="grid grid-cols-5" aria-label="Nilai 1 sampai 5" value={score} allowEmpty onValueChange={(v) => { setScore(v); setError(undefined); }} options={SCORES} />
        <p className="m-0 flex justify-between gap-4 text-[0.94rem] text-[var(--label-2)]"><span>1 sangat kurang</span><span className="text-right">5 sangat baik</span></p>
      </div>
      <Button type="submit" className={button} aria-disabled={busy}>{busy ? "Mengirim…" : "Kirim Nilai"}</Button>
    </form>
  );
}
