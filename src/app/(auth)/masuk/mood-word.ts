// Pure mood transitions and WIB hour bucket for the interactive reception on /masuk and /verifikasi.
// Never receives field values, lengths, error codes or server messages.

export type Mood = "idle" | "email" | "password" | "shown" | "sending" | "refused" | "accepted";
export type FocusTarget = "none" | "email" | "password";
export type FormPhase = "ready" | "sending" | "refused" | "accepted";
export type DayHour = "pagi" | "siang" | "sore" | "malam";

export function moodWord(input: { focus: FocusTarget; shown: boolean; phase: FormPhase }): Mood {
  if (input.phase === "sending") return "sending";
  if (input.phase === "accepted") return "accepted";
  if (input.phase === "refused") return "refused";
  if (input.focus === "email") return "email";
  if (input.focus === "password") return input.shown ? "shown" : "password";
  return "idle";
}

export function dayHour(now: Date = new Date()): DayHour {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Asia/Jakarta" }).format(now));
  return h < 4 ? "malam" : h < 11 ? "pagi" : h < 15 ? "siang" : h < 18 ? "sore" : "malam";
}
