// The "belum aktif" lines on screen follow src/lib/sending.ts. A sender counts as wired when a file under src calls it outside its own module and,
// for WhatsApp, passes it a port (the default is the mock, which reaches nobody).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { NAV } from "../../src/components/shell/nav";
import { inboxSending, SENDER_WIRED, whatsappSending } from "../../src/lib/sending";

const SRC = join(import.meta.dirname, "../../src");
const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
  .map((e) => join(e.parentPath, e.name));
const callers = (fn: string, own: string) =>
  files.filter((f) => relative(SRC, f) !== own && readFileSync(f, "utf8").split("\n").some((l) => !/^\s*(\/\/|\*)/.test(l) && l.includes(`${fn}(`)))
    .map((f) => relative(SRC, f));

describe("sending flags match the code", () => {
  it.each([
    ["satusehat", "runSatusehatSync", "modules/integrations/satusehat/satusehat.ts"],
    ["digest", "runDigest", "modules/reporting/digest/run.ts"],
  ] as const)("%s is wired exactly when %s has a caller", (flag, fn, own) => {
    expect(readFileSync(join(SRC, own), "utf8")).toContain(`function ${fn}(`); // the sender still exists under this name
    expect(callers(fn, own).length > 0, `callers: ${callers(fn, own).join(", ")}`).toBe(SENDER_WIRED[flag]);
  });

  // N14: the worker calls the dispatch behind the flag; the flag is true once that call passes the real port, never while it would use the mock.
  it("whatsapp is wired exactly when the worker's dispatch leaves the mock port, and its only caller asks the flag first", () => {
    const own = "modules/messaging/outbound/outbound.ts";
    expect(callers("runOutboundDispatch", own)).toEqual(["workers/runner.ts"]);
    const calls = readFileSync(join(SRC, "workers/runner.ts"), "utf8").match(/^.*runOutboundDispatch\(.*$/gm)!;
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("if (whatsappSending()) await runOutboundDispatch(");
    expect(readFileSync(join(SRC, own), "utf8")).toContain("o.port ?? mockInboxPort()");
    expect(/\bport\b/.test(calls[0])).toBe(SENDER_WIRED.whatsapp);
  });

  // Replies skip the queue: they are real once inbox.ts stops defaulting to the mock port, or a caller passes one.
  it("inbox is wired exactly when its replies leave the mock port", () => {
    const own = "modules/messaging/inbox/inbox.ts";
    const mockDefault = /defaultPort \?\?= mockInboxPort\(\)/.test(readFileSync(join(SRC, own), "utf8"));
    const senders = callers("sendInboxMessage", own);
    expect(senders).toContain("app/(app)/pesan/actions.ts");
    const portPassed = senders.some((f) => /sendInboxMessage\([^;]*\bport\b/.test(readFileSync(join(SRC, f), "utf8")));
    expect(!mockDefault || portPassed).toBe(SENDER_WIRED.inbox);
    if (!SENDER_WIRED.inbox) expect(inboxSending()).toBe(false);
  });

  it("WhatsApp never reads as sending while no sender is wired", () => {
    if (!SENDER_WIRED.whatsapp) expect(whatsappSending()).toBe(false);
  });

  // The doctor's page is what became of his own visits: nothing while nothing is sent, so no menu item until then (AU-clinical-11).
  it("SATUSEHAT is in the doctor's menu exactly while it is sent", () => {
    const row = NAV.flatMap((g) => g.pages).find((p) => p.id === "satusehat")!;
    expect(row.roles.includes("doctor")).toBe(SENDER_WIRED.satusehat);
    for (const r of ["owner", "admin_pusat", "manager", "facility_head", "records_officer"] as const) expect(row.roles, r).toContain(r);
  });
});
