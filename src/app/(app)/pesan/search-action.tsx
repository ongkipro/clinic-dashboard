"use server";
// Cari percakapan (VF-1): the words travel in the POST body only (PR-76) and are not written to a log. The answer is the list itself.
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import type { ListSearch } from "../../../components/templates/search-over-list";
import { str } from "../../../lib/form";
import { SEARCH_HINT, searchable } from "../../../lib/list-search";
import { NOT_READ, unsure } from "../../../lib/unsure";
import { INBOX_PAGE, inboxPage } from "../../../modules/messaging/inbox/inbox";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { branchZones } from "../active-zone";
import { Conversations } from "./conversations";

export async function searchInboxAction(_: ListSearch, f: FormData): Promise<ListSearch> {
  const q = str(f, "q");
  if (!q) return {};
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { q, error: "Anda tidak memiliki akses ke percakapan." };
  if (staleContext(f, rc.active.context)) return { q, error: STALE_CONTEXT };
  if (!searchable(q)) return { q, error: SEARCH_HINT };
  try {
    return await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const l = await inboxPage(db, { search: q });
      const zoneOf = await branchZones(db);
      return { q, found: l.total, list: l.total === 0 ? undefined : (
        <>
          {l.total > INBOX_PAGE && <p className="m-0 px-2 text-xs text-muted-foreground">{`${INBOX_PAGE} teratas. Ketik lebih lengkap untuk mempersempit.`}</p>}
          <Conversations label="Hasil pencarian" rows={l.conversations} now={l.now} zoneOf={zoneOf} />
        </>
      ) };
    });
  } catch (e) {
    return { q, error: e instanceof CommandError ? "Anda tidak memiliki akses ke percakapan." : unsure("pesan cari", e, NOT_READ) };
  }
}
