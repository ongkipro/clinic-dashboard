// The form key after a failed write (HYG-AUDIT-2 review MINOR-4, HYG-AUDIT-39 W7). A known answer (a domain refusal: CommandError, or the
// go-live gate) committed nothing, so n rotates and the remounted form gets a fresh idempotency key. Any other error is an unknown outcome
// that may have committed: n stays, the form keeps its key, and a retry replays the stored answer instead of posting the money twice.
import { CommandError } from "../../../lib/command";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";

// ERR_IDEMPOTENCY_CONFLICT is not a known answer: it means this key was already used with another body, typically after an unknown
// outcome and an edit, so the first post may have committed. Keeping the key makes the next press fail again instead of posting a
// second time under a fresh key (REVIEW-W7 m1); the copy tells the user to reload.
export const known = (e: unknown) =>
  e instanceof GoLiveBlockedError || (e instanceof CommandError && e.code !== "ERR_IDEMPOTENCY_CONFLICT");
export const nAfter = (p: { n?: number }, e: unknown) => (known(e) ? (p.n ?? 0) + 1 : (p.n ?? 0));
