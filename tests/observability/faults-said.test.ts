// A part that fails beside the work that goes on is still said: one line with a code and an id, never a name, a number or a domain; a refusal says nothing.
import type pg from "pg";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { guarded } from "../../src/app/(app)/ringkasan/owner/guard";
import { CommandError } from "../../src/lib/command";
import { exportCsv } from "../../src/modules/commission/commission";
import { requestPublicBookingOtp } from "../../src/modules/public-site/booking/db";
import { setResidencyOpinion } from "../../src/modules/vendor/profile/profile";
import { runSiteDomains, type SiteDomainsDeps } from "../../src/workers/site-domains";

let said: unknown[][] = [];
beforeEach(() => { said = []; vi.spyOn(console, "error").mockImplementation((...a) => void said.push(a)); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const pgError = (code: string, message: string) => Object.assign(new Error(message), { code });
// `answer` gives the rows of a statement, or throws.
const db = (answer: (sql: string) => object[]) => ({ query: async (sql: string) => ({ rows: answer(sql) }) }) as never;

it("own domains: a failed name is logged by its id, and the round keeps saying that our own address was silent", async () => {
  const due = [{ id: "d1", name: "www.klinik-uji.co.id", domain: "klinik-uji.co.id", state: "active", provider_id: "hand", proof: "p" }];
  const pool = db((sql) => { if (sql.includes("site_domain_due")) return [{ r: due }]; throw pgError("40P01", "deadlock on www.klinik-uji.co.id"); });
  const deps = (up: boolean): SiteDomainsDeps => ({ adapter: null, target: "t", secret: "s", control: async () => up, eyes: { proof: async () => "yes", target: async () => "yes", probe: async () => null } as never });
  expect((await runSiteDomains(pool, deps(false))).code).toBe("control_failed");
  expect((await runSiteDomains(pool, deps(true))).code).toBe("name_failed");
  expect(said).toHaveLength(2);
  expect(said[0][1]).toMatchObject({ hostname: "d1", code: "40P01" });
  expect(JSON.stringify(said)).not.toContain("klinik-uji");
});

it("online booking: when the code cannot be sent and the entries cannot be cleared either, both are said without the entries", async () => {
  const c = db((sql) => {
    if (sql.includes("otp_abort")) throw pgError("57014", "canceled for Pasien Rahasia");
    return sql.includes("otp_request") ? [{ res: { state: "otp_sent" } }] : [{}];
  });
  const out = await requestPublicBookingOtp(c, { slug: "uji", treatmentSlug: "facial", branchSlug: "a", slotStartIso: "2027-01-01T03:00:00Z", sourceTag: "situs", phoneE164: "+6281200000001", patientName: "Pasien Rahasia",
    birthDate: "1990-01-01", sex: "female", otpCode: "123456", intentToken: "tok", clientIp: "198.51.100.1" }, { DEPLOY_ENV: "local" }, { sendOtp: async () => { throw new Error("down"); } });
  expect(out).toEqual({ state: "send_failed" });
  expect(said.map((x) => x[0])).toEqual(["public_booking_otp_abort_failed", "public_booking_otp_send_failed"]);
  expect(said[0][1]).toMatchObject({ code: "57014" });
  expect(JSON.stringify(said)).not.toMatch(/Rahasia|62812/);
});

it("a part of a page: a refusal is quiet, a fault is logged with the reader, both leave the part out", async () => {
  const c = db(() => []) as pg.ClientBase;
  expect(await guarded(c, "lead.campaigns", async () => { throw new CommandError("ERR_FORBIDDEN"); })).toBeNull();
  expect(said).toEqual([]);
  expect(await guarded(c, "lead.campaigns", async () => { throw pgError("42703", "column for Pasien Rahasia"); })).toBeNull();
  expect(said).toEqual([["page: reader failed", { reader: "lead.campaigns", error: "Error", code: "42703" }]]);
});

it("the commission file: a name a spreadsheet would run as a formula is text, also after a space or a control character", () => {
  const row = { staff_id: "x", gross: -5, adjustments: 0, carry_forward_in: 0, net_payable: 1, carry_forward_out: 0, lowered: null, recovered: null, debt: null, withheld: null, employment: null, recovered_months: [] };
  const names = [" =1+1", "\n@SUM(A1)", "\u0001=1", "=1", "Sari, Uji"].map((staff_name) => ({ ...row, staff_name }));
  const csv = exportCsv({ period: "2026-01", approved_on: null, paid_on: null, paid_method: null, rows: names });
  for (const x of ["2026-01,' =1+1,-5,", `2026-01,"'\n@SUM(A1)",-5,`, "2026-01,'\u0001=1,", "2026-01,'=1,", `2026-01,"Sari, Uji",`]) expect(csv).toContain(x);
});

it("the day of a legal opinion: today in Jakarta is allowed after 17.00 UTC, tomorrow and a year before 2000 are not", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-24T17:30:00Z")); // 00.30 WIB on the 25th
  const c = Object.assign(db(() => [{}]), { getTransactionStatus: () => "I" }) as pg.ClientBase;
  const on = (date: string) => setResidencyOpinion(c, { accountId: "a", vendorRole: "platform_owner" } as never, { ref: "PH/1", date, outcome: "positive", file: Buffer.alloc(2048) }, "Uji tanggal").then(() => "ok", (e: Error) => e.message);
  expect(await on("2026-12-25")).toBe("ok");
  for (const d of ["2026-12-26", "1999-12-31", "2026-02-30"]) expect(await on(d)).toBe("invalid date");
});
