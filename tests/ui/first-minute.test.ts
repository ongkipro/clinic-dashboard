// Mulai di Sini (/saya/mulai): every page named there is a page of that role's own menu, so nobody is sent to a refusal on the first day.
import { describe, expect, it } from "vitest";
import { invitationsToShow } from "../../src/modules/org/staff/staff";
import { ROLES } from "../../src/auth/policy";
import { FIRST_PAGES } from "../../src/app/(app)/saya/mulai/steps";
import { menuFor, SAYA } from "../../src/components/shell/nav";

describe("Mulai di Sini", () => {
  it.each(ROLES.filter((r) => r !== "owner"))("%s: three pages, all its own", (role) => {
    const own = [...menuFor(role).flatMap((g) => g.pages), ...SAYA.filter((p) => p.roles.includes(role))].map((p) => p.id);
    const ids = FIRST_PAGES[role].map(([id]) => id);
    expect(ids).toHaveLength(3);
    expect(ids.filter((id) => !own.includes(id))).toEqual([]);
  });
});

describe("the list of invitations", () => {
  const row = (email: string, state: string) => ({ email, state });
  it("puts what waits first and leaves out what a newer invitation replaced", () => {
    expect(invitationsToShow([row("c@x.test", "accepted"), row("a@x.test", "pending"), row("a@x.test", "cancelled"), row("b@x.test", "expired"), row("d@x.test", "cancelled"), row("c@x.test", "expired")])).toEqual([
      row("a@x.test", "pending"), row("b@x.test", "expired"), row("c@x.test", "accepted"), row("d@x.test", "cancelled"),
    ]);
  });
});
