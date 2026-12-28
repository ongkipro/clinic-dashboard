"use client";
// Step 2 has two plain GET forms: branch, date and doctor above, the hours of the last load below. Changing a field above and pressing Lanjut below
// kept the old branch (S-booking-1). After hydration a change loads the new hours by itself, and until they stand there the hours and Lanjut cannot be
// used. Without JavaScript the button "Lihat Waktu Tersedia" does the same.
import { useEffect, useRef, useState } from "react";

const WAIT_MS = 700; // a date typed digit by digit and a list walked with the arrow keys change more than once

export function FollowChoice({ hours }: { hours: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    const below = document.getElementById(hours);
    if (!form || !below) return;
    let timer = 0;
    const shown = () => {
      form.reset(); // back to the choice the hours below belong to
      window.clearTimeout(timer);
      below.inert = false;
      setSaid(null);
    };
    // Back brings the last page with the browser's own copy of the fields, next to hours of another choice.
    if ((performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "back_forward") shown();
    const fields = [...form.querySelectorAll<HTMLSelectElement | HTMLInputElement>("select, input")];
    const changed = () => fields.some((el) => el.value !== (el instanceof HTMLSelectElement ? [...el.options].find((o) => o.defaultSelected)?.value ?? el.value : el.defaultValue));
    const follow = () => {
      window.clearTimeout(timer);
      if (!changed()) return shown();
      below.inert = true;
      const branch = form.querySelector<HTMLSelectElement>("select[name=cabang]")?.selectedOptions[0]?.text.trim();
      if (!form.matches(":valid")) return setSaid(form.querySelector<HTMLInputElement>("input[type=date]")?.validity.rangeOverflow ? "Tanggal itu terlalu jauh. Pilih yang lebih dekat." : "Lengkapi tanggalnya untuk melihat jam.");
      setSaid(`Memuat jam${branch ? ` di ${branch}` : ""}…`);
      timer = window.setTimeout(() => form.requestSubmit(), WAIT_MS);
    };
    if (changed()) follow(); // changed before the script was there
    const onShow = (e: PageTransitionEvent) => e.persisted && shown();
    form.addEventListener("input", follow);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.clearTimeout(timer);
      form.removeEventListener("input", follow);
      window.removeEventListener("pageshow", onShow);
    };
  }, [hours]);
  return <p ref={ref} role="status" className="m-0 min-h-[1.5em] text-[0.875rem] text-[var(--label-2)]">{said ?? "Jam di bawah ikut berubah saat pilihan diganti."}</p>;
}
