"use client";
// One sentence when the address asks for a period the readers do not give: longer than 366 days, or dates that are no period. The page shows
// `from` to `to` instead, and without this line nobody would see that. Reads ?dari and ?sampai itself, so a page only says what it shows.
import { useSearchParams } from "next/navigation";
import { formatDateId, parseIsoDate } from "./form-date";

/** The longest period the money and report readers give (their own bound in the database): the last day at most 366 days after the first. */
export const MAX_PERIOD_DAYS = 366;
const periodDays = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

export function periodNotice(asked: { from: string | null; to: string | null }, shown: { from: string; to: string }): string | null {
  const { from, to } = asked;
  if ((!from && !to) || (from === shown.from && to === shown.to) || (!from && to === shown.to) || (!to && from === shown.from)) return null;
  const now = shown.from === shown.to ? formatDateId(shown.from) : `${formatDateId(shown.from)} – ${formatDateId(shown.to)}`;
  const long = !!parseIsoDate(from) && !!parseIsoDate(to) && periodDays(from!, to!) > MAX_PERIOD_DAYS;
  return `${long ? `Periode paling lama ${MAX_PERIOD_DAYS} hari.` : "Periode itu tidak bisa dipakai."} Yang tampil sekarang ${now}.`;
}

export function PeriodNotice({ from, to }: { from: string; to: string }) {
  const q = useSearchParams();
  const text = periodNotice({ from: q?.get("dari") ?? null, to: q?.get("sampai") ?? null }, { from, to });
  return text && <p role="status" data-slot="period-notice" className="m-0 basis-full text-sm font-medium text-foreground">{text}</p>;
}
