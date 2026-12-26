// Words of Dokumen Cabang: the state of the current paper of one kind at one branch.
import { isOpenKind, PAPERS } from "../../../../modules/compliance/paper-kinds";
import type { BranchPaper, PracticeChange } from "../../../../modules/compliance/papers";

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });
export const day = (d: string) => fmt.format(new Date(`${d}T00:00:00Z`));

export function paperStatus(p: Pick<BranchPaper, "validUntil" | "daysLeft"> | undefined): { tone: "success" | "warning" | "danger" | "neutral"; label: string } {
  if (!p) return { tone: "neutral", label: "Belum dicatat" };
  if (p.validUntil === null || p.daysLeft === null) return { tone: "success", label: "Tersimpan" };
  if (p.daysLeft < 0) return { tone: "danger", label: `Sudah habis ${day(p.validUntil)}` };
  return p.daysLeft <= 60 ? { tone: "warning", label: `Segera habis, ${day(p.validUntil)}` } : { tone: "success", label: `Berlaku sampai ${day(p.validUntil)}` };
}

// While the date of a new paper is typed: the last one recorded reminds, also when it is an old paper (so a wrong date can be corrected).
export const olderNote = (now: string | undefined, typed: string) =>
  now && typed && typed < now ? `Tanggal ini lebih lama dari dokumen yang sekarang (${day(now)}). Dokumen yang terakhir disimpan yang dipakai untuk pengingat.` : null;

export const paperName = (p: Pick<BranchPaper, "kind" | "title">) => p.title ?? PAPERS[p.kind].label;

// lazy: an open paper cannot be put away; 60 days after its end date it moves to Dokumen sebelumnya by itself. Upgrade: a "sudah tidak dipakai" record.
export const isPast = (p: Pick<BranchPaper, "kind" | "current" | "daysLeft">) => !p.current || (isOpenKind(p.kind) && p.daysLeft !== null && p.daysLeft < -60);

const SAID: Record<PracticeChange["part"], Record<PracticeChange["change"], string>> = {
  doctor: { start: "mulai praktik di cabang ini", stop: "tidak lagi praktik di cabang ini" },
  responsible: { start: "menjadi penanggung jawab cabang", stop: "tidak lagi menjadi penanggung jawab cabang" },
};
export const changeLine = (c: Pick<PracticeChange, "name" | "part" | "change" | "on">) => `${c.name} ${SAID[c.part][c.change]}, tercatat ${day(c.on)}`;
