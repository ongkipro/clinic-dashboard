// Request-side context (PR-84): the session gates first, then the stored selection
// (httpOnly cookie, per device; 17: "the last choice is remembered per device"),
// re-validated on every request by activeContext(). Server only.
import "server-only";
import { cookies, headers } from "next/headers";
import type pg from "pg";
import { cache } from "react";
import { getAuth } from "../../../auth/instance";
import { APP_GROUP_ROLE } from "../../../db/rls/context";
import { openAppPool } from "../../../db/rls/pool";
import { appPoolLimits, tieToRequest } from "../../../db/rls/share";
import { accountMemberships } from "../identity";
import { type ActiveContext, activeContext, parseSelection, type Selection } from "./context";

export const CONTEXT_COOKIE = "clinic_context";

let pool: Promise<pg.Pool> | undefined;
export function appPool(): Promise<pg.Pool> {
  const url = process.env.APP_DATABASE_URL;
  if (!url) throw new Error("APP_DATABASE_URL is required");
  const { max, share } = appPoolLimits(process.env.APP_POOL_MAX);
  pool ??= openAppPool({ connectionString: url, max, connectionTimeoutMillis: 8_000 }, APP_GROUP_ROLE, "app", share).catch((e) => {
    pool = undefined;
    throw e;
  });
  return pool;
}

export type RequestContext =
  | { kind: "ok"; accountId: string; sessionId: string; active: ActiveContext; selection: Selection; locksAfterMs?: number }
  | { kind: "redirect"; to: "/masuk" | "/aktifkan-2fa" | "/terkunci" }
  | { kind: "blocked"; accountId: string };

export async function storedSelection(): Promise<Selection> {
  return parseSelection((await cookies()).get(CONTEXT_COOKIE)?.value);
}

// One answer per page render: the layout, the page and its parts ask together (3 to 5 times a page, about ten round trips each). React keeps it for
// that render only; a server action, a route handler and the render after an action ask again.
export function requestContext(opts: { activity?: boolean } = {}): Promise<RequestContext> {
  return askContext(opts.activity);
}

/** Whether the session of this request belongs to the person a page was drawn for, also while it is locked or owes a step. No session: null. */
export async function sessionIsOf(staffId: string): Promise<boolean | null> {
  const gate = await (await getAuth()).checkSession(await headers(), { activity: false });
  if (gate.gate === "anonymous") return null;
  const db = await (await appPool()).connect();
  try {
    return (await accountMemberships(db, gate.userId)).some((m) => m.staffId === staffId);
  } finally {
    db.release();
  }
}

const askContext = cache(async (activity: boolean | undefined): Promise<RequestContext> => {
  const opts = activity === undefined ? {} : { activity };
  const h = await headers(); // request-time first: nothing below runs at prerender
  const gate = await (await getAuth()).checkSession(h, opts);
  if (gate.gate === "anonymous") return { kind: "redirect", to: "/masuk" };
  if (gate.gate === "enrol_totp") return { kind: "redirect", to: "/aktifkan-2fa" };
  if (gate.gate === "reauth") return { kind: "redirect", to: "/masuk" };
  if (gate.gate === "locked") return { kind: "redirect", to: "/terkunci" };
  if (gate.gate !== "ok") return { kind: "redirect", to: "/masuk" }; // fail closed
  tieToRequest(gate.binding, h); // Next gives one headers object per request; every binding of this request shares its "something is stored"
  const selection = await storedSelection();
  const app = await appPool();
  const active = await activeContext(app, gate.userId, selection, gate.sessionId);
  // HYG-026: the acting context carries the factory's opaque binding of this request's authenticated session, so a
  // step-up is checked against this request's session.
  if (active) return { kind: "ok", accountId: gate.userId, sessionId: gate.sessionId, active: { ...active, context: { ...active.context, session: gate.binding } }, selection, locksAfterMs: gate.locksAfterMs };
  // No context left. Only end the session when the account still has a usable membership overall
  // (empty selection), meaning session revocation excluded every usable membership (PR-91, DEC-117 Row 2b P2).
  if (await activeContext(app, gate.userId, {})) {
    await (await getAuth()).endSession(gate.sessionId);
    return { kind: "redirect", to: "/masuk" };
  }
  return { kind: "blocked", accountId: gate.userId };
});
