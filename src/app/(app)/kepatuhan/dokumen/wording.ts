// Words of Dokumen Cabang: the state of the current paper of one kind at one branch.
import type { BranchPaper } from "../../../../modules/compliance/papers";

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
export const day = (d: string) => fmt.format(new Date(`${d}T00:00:00Z`));

export function paperStatus(p: Pick<BranchPaper, "validUntil" | "daysLeft"> | undefined): { tone: "success" | "warning" | "danger" | "neutral"; label: string } {
  if (!p) return { tone: "neutral", label: "Belum dicatat" };
  if (p.validUntil === null || p.daysLeft === null) return { tone: "success", label: "Tersimpan" };
  if (p.daysLeft < 0) return { tone: "danger", label: `Habis ${day(p.validUntil)}` };
  return p.daysLeft <= 60 ? { tone: "warning", label: `Habis ${day(p.validUntil)}` } : { tone: "success", label: `Berlaku sampai ${day(p.validUntil)}` };
}

// While the date of a new paper is typed: the last one recorded reminds, also when it is an old paper (so a wrong date can be corrected).
export const olderNote = (now: string | undefined, typed: string) =>
  now && typed && typed < now ? `Tanggal ini lebih lama dari dokumen yang sekarang (${day(now)}). Dokumen yang terakhir disimpan yang dipakai untuk pengingat.` : null;
