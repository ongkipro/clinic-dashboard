// The browser's half of the sign-in: what a refusal says (never the server's own words) and how a typed recovery code is read.
import { afterEach, describe, expect, it, vi } from "vitest";
import { callAuth, recoveryCode } from "../../src/app/(auth)/client";
import { signInFor, unlockFor } from "../../src/lib/return-to";

afterEach(() => vi.unstubAllGlobals());
const answers = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status, headers }));

describe("refusals", () => {
  it("the limit per address names the seconds: at opening time a whole branch signs in through one connection", async () => {
    answers(429, { message: "Too many requests" }, { "X-Retry-After": "7" });
    expect(await callAuth("/sign-in/email", {})).toEqual({ ok: false, message: "Banyak percobaan masuk dari jaringan ini. Tunggu 7 detik, lalu coba lagi." });
    answers(429, { message: "Too many requests" });
    expect(await callAuth("/two-factor/verify-totp", {})).toEqual({ ok: false, message: "Terlalu banyak percobaan. Coba lagi sebentar lagi." });
  });
  it.each([
    ["INVALID_TWO_FACTOR_COOKIE", "Waktu untuk memasukkan kode sudah habis. Masuk lagi dengan kata sandi."],
    ["INVALID_BACKUP_CODE", "Kode cadangan tidak cocok atau sudah pernah dipakai. Coba kode lain."],
    ["SOMETHING_NEW", "Permintaan tidak dapat diproses. Coba Lagi."],
  ])("%s has words", async (code, message) => {
    answers(401, { code, message: "raw" });
    expect(await callAuth("/two-factor/verify-backup-code", {})).toEqual({ ok: false, code, message });
  });
});

it.each([["aB3dE-7fGh2", "aB3dE-7fGh2"], [" aB3dE 7fGh2 ", "aB3dE-7fGh2"], ["aB3dE7fGh2", "aB3dE-7fGh2"], ["aB3dE–7fGh2", "aB3dE-7fGh2"], ["abc", "abc"]])("recovery code %j is read as %j", (typed, read) => expect(recoveryCode(typed)).toBe(read));

it.each([
  ["/pasien/1?q=a%20b", "/masuk?ke=%2Fpasien%2F1%3Fq%3Da%2520b"],
  ["//evil.test", "/masuk"],
  ["/", "/masuk"],
  [null, "/masuk"],
  [`/kasir?${"a".repeat(600)}`, "/masuk"],
])("a page opened without a session (%j) goes to %s", (page, to) => { expect(signInFor(page)).toBe(to); expect(unlockFor(page)).toBe(to.replace("/masuk", "/terkunci")); });
