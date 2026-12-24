// What the Tim page says about access: the interval is set in the database (vendor_access_review_due, 0400); this is its word on the screen.
import type { TeamMember } from "../../../modules/vendor/team/team";

export const REVIEW_EVERY_DAYS = 90;
const UNUSED_DAYS = 45;
const DAY = 86_400_000;

export const unused = (m: TeamMember, now: Date) => now.getTime() - Date.parse(m.last_seen ?? m.since) > UNUSED_DAYS * DAY;

/** The approvals that nobody can give with the team as it is: every approval needs a second person with an authenticator. */
export function gaps(staff: readonly TeamMember[]): string[] {
  const able = (role: string) => staff.filter((m) => m.state === "active" && m.totp && m.roles.some((r) => r === role)).length;
  return [
    able("platform_owner") < 2 && "Baru ada satu Pemilik Platform aktif dengan autentikator. Undangan Owner, perubahan status klinik, dan pengajuan tagihan butuh dua orang.",
    able("vendor_finance") === 0 && "Belum ada Keuangan aktif dengan autentikator. Transfer bank dan faktur pajak tidak bisa dicatat.",
  ].filter((x): x is string => x !== false);
}
