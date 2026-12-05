// Old path-form link /masuk/pulihkan/<token> (before HYG-AUDIT-69): a fixed page that moves the token to the fragment in the browser
// (src/auth/legacy-link.ts). This handler never reads the token.
import { legacyLinkPage } from "../../../../../auth/legacy-link";

export function GET(request: Request): Response {
  return legacyLinkPage(request, "/masuk/pulihkan");
}
