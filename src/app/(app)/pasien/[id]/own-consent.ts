// Patients under 18 (P27, rulebook 191): no promo consent before the 18th birthday; afterwards the patient confirms the number and agrees in person.
// Words for the page only: promo_allowed (0243) and consent_grant (0246) decide.
const wib = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
/** Whether the moment lies before the 18th birthday (29 February counts from 1 March). */
export const asMinor = (birthDate: string, iso: string) => {
  const [y, m, d] = birthDate.slice(0, 10).split("-").map(Number);
  return wib(iso) < new Date(Date.UTC(y + 18, m - 1, d)).toISOString().slice(0, 10);
};
type Row = { purpose: string; grantedAt: string; withdrawnAt: string | null };
/** `old`: the active purposes that were signed before the 18th birthday. At 18 each can be signed again (consent_grant, 0246, replaces it), so the
 *  request ends by itself once the patient has signed or withdrawn them. */
export function ownConsent(birthDate: string, consents: Row[], now: string) {
  const minor = asMinor(birthDate, now);
  const old = minor ? [] : consents.filter((c) => c.withdrawnAt === null && asMinor(birthDate, c.grantedAt)).map((c) => c.purpose);
  return { minor, old, ask: old.length > 0 };
}
