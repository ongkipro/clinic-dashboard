// One shared RFC 5545 .ics calendar file builder for patient appointments (confirmation and Halaman Pasien).
// PRIV-15: includes clinic, branch, address and time only; structurally excludes treatment, doctor, diagnosis or patient name.

export const ICS_HEADERS = {
  "content-type": "text/calendar; charset=utf-8",
  "content-disposition": 'attachment; filename="janji-kunjungan.ics"',
  "cache-control": "private, no-store",
  "cdn-cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
} as const;

export type AppointmentIcsInput = {
  uid: string;
  clinic: string;
  branch: string | null;
  address: string | null;
  startsAt: string;
  endsAt: string;
  held?: boolean; // waits for its DP: the entry must not read as a settled visit
  now?: Date;
};

/** RFC 5545 §3.3.11 TEXT escaping; strips C0/DEL control characters so inputs can never inject new properties. */
export function escapeIcsText(raw: string): string {
  return raw
    .replace(/\r\n|\r/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/** RFC 5545 §3.1 folding at 75 UTF-8 octets, never splitting inside a multi-byte character. */
export function foldIcsLine(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (bytes + chBytes > limit && current.length > 0) {
      parts.push(current);
      current = ch;
      bytes = chBytes;
      limit = 74; // continuation line starts with a single 1-byte space
    } else {
      current += ch;
      bytes += chBytes;
    }
  }
  if (current.length > 0) parts.push(current);
  return parts.join("\r\n ");
}

/** UTC timestamp formatted as YYYYMMDDTHHMMSSZ (RFC 5545 §3.3.5 FORM #2). */
export function icsUtc(iso: string | Date): string | null {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function appointmentIcs(input: AppointmentIcsInput): string | null {
  const startMs = Date.parse(input.startsAt);
  const endMs = Date.parse(input.endsAt);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return null;
  const dtStart = icsUtc(new Date(startMs));
  const dtEnd = icsUtc(new Date(endMs));
  const dtStamp = icsUtc(input.now ?? new Date());
  if (!dtStart || !dtEnd || !dtStamp) return null;

  const safeUid = input.uid.replace(/[^A-Za-z0-9._@-]/g, "").slice(0, 128);
  if (!safeUid) return null;

  const clinic = input.clinic.trim() || "Klinik";
  const branch = input.branch?.trim() || null;
  const address = input.address?.trim() || null;
  const summary = `Janji di ${clinic}${input.held ? " (menunggu DP)" : ""}`;
  const location = [branch, address].filter(Boolean).join(", ") || clinic;
  const description = [
    `Klinik: ${clinic}`,
    ...(branch ? [`Cabang: ${branch}`] : []),
    ...(address ? [`Alamat: ${address}`] : []),
    ...(input.held ? ["Jamnya ditahan sampai batas DP. Tanpa DP, janji ini dilepas."] : []),
  ].join("\n");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//KlinikMu//Janji Kunjungan//ID",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${safeUid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `STATUS:${input.held ? "TENTATIVE" : "CONFIRMED"}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(location)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
