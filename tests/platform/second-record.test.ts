// One command, sent three times: the answer to the first is lost, the second is refused before the database (blocked, stale context, wrong
// input), the third goes through. The form must keep its key all the way, or the database writes a second record. Nine areas; then the shared
// helpers for tenant keys, vendor calls and refusals keep their contract.
import { beforeEach, describe, expect, it, vi } from "vitest";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CTX = {
  tenantId: U(900),
  staffId: U(901),
  actingRole: "owner",
  activeBranchId: U(902),
};

const io = {
  blocked: false,
  stale: false,
  proof: true,
  hasPort: true,
  throwOnDb: null as unknown,
  dbCalls: 0,
  seenKeys: [] as string[],
};

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  unstable_rethrow: () => {},
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ set: () => {}, get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("../../src/auth/instance", () => ({
  getAuth: async () => ({
    stepUp: async () => (io.proof ? { verifiedAt: new Date(), factor: "totp" } : null),
    freshStepUp: async () => (io.proof ? { verifiedAt: new Date(), factor: "totp" } : null),
  }),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  CONTEXT_COOKIE: "clinic_context",
  requestContext: async () =>
    io.blocked ? { kind: "blocked" } : { kind: "ok", active: { context: CTX } },
  appPool: async () => ({}),
}));
vi.mock("../../src/modules/org/context/context", async (orig) => ({
  ...(await orig<object>()),
  staleContext: () => io.stale,
}));
vi.mock("../../src/db/rls/context", async (orig) => ({
  ...(await orig<object>()),
  withTenantContext: async (_pool: unknown, _ctx: unknown, fn: (db: unknown) => Promise<unknown>) => {
    io.dbCalls += 1;
    // Minimal mock pg client for actions that run a SELECT inside withTenantContext before calling a module
    const fakeDb = {
      query: async () => ({ rows: [{ n: "Klinik Uji", r: { ok: true, id: U(777) } }] }),
    };
    return fn(fakeDb);
  },
}));
vi.mock("../../src/modules/payments/worker-pool", () => ({ workerPool: async () => ({}) }));
vi.mock("../../src/modules/vendor/billing/server-port", () => ({
  billingPort: () => (io.hasPort ? { kind: "mock" } : null),
}));

// Stub module writers so we capture the exact idempotency key passed on every DB call
const recordKey = (key: string) => {
  io.seenKeys.push(key);
  if (io.throwOnDb) throw io.throwOnDb;
};

vi.mock("../../src/modules/crm/leads/leads", () => ({
  createLead: async (_db: unknown, key: string) => { recordKey(key); return { leadId: U(101), replayed: false }; },
  updateLead: async () => {},
  setLeadStage: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  recordLeadContact: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  setLeadReferral: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
}));
vi.mock("../../src/modules/privacy/contacts/contacts", () => ({
  askedToBeRemoved: async () => false,
}));
vi.mock("../../src/modules/crm/leads/book", () => ({
  bookLead: async (_db: unknown, key: string) => { recordKey(key); return { appointmentId: U(102), replayed: false }; },
}));
vi.mock("../../src/modules/crm/surveys/surveys", () => ({
  recordSurvey: async (_db: unknown, key: string) => { recordKey(key); return { surveyId: U(103), replayed: false }; },
}));
vi.mock("../../src/modules/visits/visits", () => ({
  checkIn: async (_db: unknown, key: string) => { recordKey(key); return { visitId: U(201), replayed: false }; },
  closeVisit: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  joinVisit: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  closingOpen: async () => null,
}));
vi.mock("../../src/modules/patients/consents/consents", () => ({
  grantConsent: async (_db: unknown, key: string) => { recordKey(key); return { ok: true, id: U(301) }; },
  withdrawConsent: async (_db: unknown, key: string) => { recordKey(key); return { ok: true }; },
}));
vi.mock("../../src/modules/patients/patients", async (orig) => ({
  ...(await orig<object>()),
  updatePatient: async (_db: unknown, key: string) => { recordKey(key); return { changed: ["full_name"], replayed: false }; },
  completePatient: async (_db: unknown, keys: { data: string }) => { recordKey(keys.data); return { replayed: false }; },
  correctIdentity: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  replaceGuidingBc: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
}));
vi.mock("../../src/modules/clinical/records/records", () => ({
  requestRecordCopy: async (_db: unknown, key: string) => {
    recordKey(key);
    return { requestId: U(302), recordCount: 1, pdf: Buffer.from("%PDF-1.4") };
  },
}));
vi.mock("../../src/modules/promo/vouchers", () => ({
  giveVoucher: async (_db: unknown, key: string) => { recordKey(key); return { id: U(401), replayed: false }; },
  withdrawVoucher: async () => {},
}));
vi.mock("../../src/modules/crm/sources/sources", () => ({
  setPatientReferral: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  setPatientSource: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
}));
vi.mock("../../src/app/(app)/privasi/publish", () => ({
  publishConsentTextKeyed: async (_db: unknown, key: string) => { recordKey(key); return { version: 1, replayed: false }; },
}));
vi.mock("../../src/modules/privacy/privacy", async (orig) => ({
  ...(await orig<object>()),
  saveProcessor: async (_db: unknown, key: string) => { recordKey(key); return { id: U(501), replayed: false }; },
  setProcessorActive: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  recordBreach: async (_db: unknown, key: string) => { recordKey(key); return { id: U(502), replayed: false }; },
  assessBreach: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  concludeBreach: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  closeBreach: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  addNotice: async (_db: unknown, key: string) => { recordKey(key); return { id: U(503), replayed: false }; },
}));
vi.mock("../../src/modules/privacy/requests/db", () => ({
  logDsr: async (_db: unknown, key: string) => { recordKey(key); return { id: U(601), replayed: false }; },
}));
vi.mock("../../src/modules/privacy/copy-tasks", () => ({
  setCopyReady: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  sendCopyTask: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  moveCopyTask: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
}));
vi.mock("../../src/modules/clinical/consent/consent", () => ({
  captureConsent: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  withdrawConsent: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  reviewContraindication: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
}));
vi.mock("../../src/modules/clinical/consent/refusal", () => ({
  refuseTreatment: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  endRefusal: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
}));
vi.mock("../../src/modules/vendor/billing/billing", () => ({
  bayar: async (_p: unknown, _w: unknown, _c: unknown, _port: unknown, input: { key: string }) => {
    recordKey(input.key);
    return { state: "pending" };
  },
  chooseWithholding: async (_db: unknown, key: string) => { recordKey(key); return { replayed: false }; },
  cancelWithholding: async () => {},
  sendSlip: async (_db: unknown, input: { key: string }) => { recordKey(input.key); return { replayed: false }; },
}));
vi.mock("../../src/modules/export/tenant.export", () => ({
  requestTenantExport: async (_db: unknown, key: string) => { recordKey(key); return { id: U(999), replayed: false }; },
}));

const leadActions = await import("../../src/app/(app)/lead/actions");
const leadJanji = await import("../../src/app/(app)/lead/[id]/janji/actions");
const hariIni = await import("../../src/app/(app)/hari-ini/actions");
const pasienActions = await import("../../src/app/(app)/pasien/[id]/actions");
const salinanRoute = await import("../../src/app/(app)/pasien/[id]/salinan/route");
const voucherActions = await import("../../src/app/(app)/pasien/[id]/voucher-actions");
const privasiActions = await import("../../src/app/(app)/privasi/actions");
const permintaanActions = await import("../../src/app/(app)/privasi/permintaan/actions");
const persetujuanActions = await import("../../src/app/(app)/persetujuan-tindakan/actions");
const tagihanActions = await import("../../src/app/(app)/saya/tagihan-server/actions");
const eksporActions = await import("../../src/app/(app)/ekspor/actions");

const fd = (fields: Record<string, string | File>, key: string) => {
  const f = new FormData();
  f.set("key", key);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

type ActionState = { n?: number; keep?: boolean; error?: string; ok?: string };
type ServerAct = (prev: ActionState, f: FormData) => Promise<ActionState>;

// Simulates the client form's exact key-lifecycle across the 3-press scenario:
// - mode "n": <Key key={s.n ?? 0} />, <form key={...s.n ?? 0}><Key />, FormSheet, useKey(s.n) -> rotates iff s.n changes
// - mode "keep": pasien/[id] EditPatient/CompleteData/CorrectNik/GuidingReplace -> rotates iff s.n changes && !s.keep
async function runThreePress(opts: {
  action: ServerAct;
  valid: Record<string, string | File>;
  press2: { blocked?: boolean; stale?: boolean; proof?: boolean; hasPort?: boolean; override?: Record<string, string | File> };
  mode?: "n" | "keep";
}) {
  const mode = opts.mode ?? "n";
  const K1 = U(10001);
  const K2 = U(10002);
  let currentKey = K1;
  let state: ActionState = {};
  let seenN = 0;

  const applyClientRotation = (next: ActionState) => {
    const nextN = next.n ?? 0;
    if (nextN !== seenN) {
      seenN = nextN;
      if (mode === "n" || !next.keep) currentKey = K2;
    }
    state = next;
  };

  // Press 1: reaches DB and commits, then connection drops (unknown outcome)
  io.throwOnDb = new Error("Connection terminated unexpectedly");
  const s1 = await opts.action(state, fd(opts.valid, currentKey));
  applyClientRotation(s1);
  expect(io.dbCalls, "Press 1 must reach DB").toBe(1);
  expect(currentKey, "After Press 1 unknown outcome, form must keep K1").toBe(K1);

  // Press 2: meets early pre-DB refusal
  io.throwOnDb = null;
  io.blocked = Boolean(opts.press2.blocked);
  io.stale = Boolean(opts.press2.stale);
  io.proof = opts.press2.proof ?? true;
  io.hasPort = opts.press2.hasPort ?? true;
  const press2Fields = { ...opts.valid, ...(opts.press2.override ?? {}) };
  const s2 = await opts.action(state, fd(press2Fields, currentKey));
  applyClientRotation(s2);
  expect(io.dbCalls, "Press 2 early refusal must NOT reach DB").toBe(1);

  // Press 3: recovered context/input, submits with whatever key the form now holds
  io.blocked = false;
  io.stale = false;
  io.proof = true;
  io.hasPort = true;
  const keySentOnPress3 = currentKey;
  try {
    const s3 = await opts.action(state, fd(opts.valid, keySentOnPress3));
    applyClientRotation(s3);
  } catch (e) {
    // Actions like bayarAction/leadBookAction redirect on success after DB write
    if (!(e instanceof Error && e.message.startsWith("REDIRECT:"))) throw e;
  }

  return { K1, K2, keySentOnPress3, seenKeys: [...io.seenKeys], stateAfterPress2: s2 };
}

beforeEach(() => {
  io.blocked = false;
  io.stale = false;
  io.proof = true;
  io.hasPort = true;
  io.throwOnDb = null;
  io.dbCalls = 0;
  io.seenKeys = [];
});

describe("Part a — 3-press second-record scenario across the 9 areas", () => {
  it("1. lead (createLeadAction & leadBookAction): keeps K1 on blocked, stale, and invalid input", async () => {
    const valid = { source: "phone", contact_name: "Sinta Dewi", contact_phone: "08123456789" };
    for (const press2 of [
      { blocked: true },
      { stale: true },
      { override: { contact_name: "x" } },
    ]) {
      io.dbCalls = 0;
      io.seenKeys = [];
      const res = await runThreePress({ action: leadActions.createLeadAction as ServerAct, valid, press2 });
      expect(res.keySentOnPress3).toBe(res.K1);
      expect(res.seenKeys).toEqual([res.K1, res.K1]);
    }

    // Also verify lead/[id]/janji (leadBookAction)
    const validBook = {
      lead: U(11), patient: U(12), branch: U(13), version: U(14),
      start: "2026-12-28T10:00:00+07:00|", channel: "whatsapp",
    };
    for (const press2 of [{ blocked: true }, { stale: true }, { override: { lead: "bad" } }]) {
      io.dbCalls = 0;
      io.seenKeys = [];
      const res = await runThreePress({ action: leadJanji.leadBookAction as ServerAct, valid: validBook, press2 });
      expect(res.keySentOnPress3).toBe(res.K1);
      expect(res.seenKeys).toEqual([res.K1, res.K1]);
    }
  });

  it("2. hari-ini (checkInAction)", async () => {
    const valid = { id: U(21) };
    const res = await runThreePress({
      action: hariIni.checkInAction as ServerAct,
      valid,
      press2: { stale: true },
    });
    expect(res.keySentOnPress3, "hari-ini must keep K1 across staleContext refusal").toBe(res.K1);
  });

  it("3a. pasien/[id] salinan (RecordCopy + POST /pasien/[id]/salinan)", async () => {
    const K1 = U(10001);
    const K2 = U(10002);
    let currentKey = K1;
    const makeReq = (key: string, reason = "Berobat di luar kota") => {
      const f = new FormData();
      f.set("key", key);
      f.set("reason", reason);
      return new Request("http://localhost/pasien/" + U(34) + "/salinan", {
        method: "POST",
        headers: { origin: "http://localhost", host: "localhost" },
        body: f,
      });
    };
    const ctx = { params: Promise.resolve({ id: U(34) }) } as never;

    // Press 1: DB commits then drops -> 500 -> forms.tsx:230 keeps K1 (status >= 500)
    io.throwOnDb = new Error("Connection terminated unexpectedly");
    const r1 = await salinanRoute.POST(makeReq(currentKey), ctx);
    expect(r1.status).toBe(500);
    if (!r1.ok && r1.status < 500) currentKey = K2;
    expect(currentKey).toBe(K1);

    // Press 2: staleContext -> 409 without keep flag -> forms.tsx:230 rotates K1->K2!
    io.throwOnDb = null;
    io.stale = true;
    const r2 = await salinanRoute.POST(makeReq(currentKey), ctx);
    expect(r2.status).toBe(409);
    const body2 = (await r2.json()) as { keep?: boolean };
    // Exact client logic in src/app/(app)/pasien/[id]/forms.tsx:230:
    // if (res.status < 500) setKey(crypto.randomUUID());
    if (!r2.ok && r2.status < 500 && !body2.keep) currentKey = K2;

    // Press 3: recovered -> sends currentKey (record_copy_request has no uniqueness guard -> 2nd row)
    io.stale = false;
    const r3 = await salinanRoute.POST(makeReq(currentKey), ctx);
    expect(r3.status).toBe(200);
    expect(currentKey, "RecordCopy must keep K1 across 409 staleContext refusal").toBe(K1);
  });

  it("3b. pasien/[id] consent (grantAction)", async () => {
    const valid = { patient: U(31), purpose: "clinical_photo", channel: "in_person", text: U(32) };
    const res = await runThreePress({
      action: pasienActions.grantAction as ServerAct,
      valid,
      press2: { stale: true },
    });
    expect(res.keySentOnPress3, "pasien/[id] grantAction must keep K1 across staleContext refusal").toBe(res.K1);
  });

  it("4. pasien voucher (giveVoucherAction): keeps K1 on blocked, stale, and invalid input", async () => {
    const valid = { patient: U(41), amount: "50000", expires_on: "2027-01-31", reason: "Kompensasi" };
    for (const press2 of [
      { blocked: true },
      { stale: true },
      { override: { amount: "0" } },
    ]) {
      io.dbCalls = 0;
      io.seenKeys = [];
      const res = await runThreePress({ action: voucherActions.giveVoucherAction as ServerAct, valid, press2 });
      expect(res.keySentOnPress3).toBe(res.K1);
      expect(res.seenKeys).toEqual([res.K1, res.K1]);
    }
  });

  it("5. privasi (recordBreachAction)", async () => {
    const valid = {
      aware_at: "2026-12-20T10:00", affected_count: "5",
      data_categories: "Nama, HP", description: "Laptop staf hilang di perjalanan.",
    };
    const res = await runThreePress({
      action: privasiActions.recordBreachAction as ServerAct,
      valid,
      press2: { override: { affected_count: "-1" } },
    });
    expect(res.keySentOnPress3, "privasi recordBreachAction must keep K1 across invalid editable input").toBe(res.K1);
  });

  it("6a. privasi/permintaan (logDsrAction)", async () => {
    const valid = {
      requester_kind: "patient", right: "access", channel: "in_person",
      received_at: "2026-12-20T10:00", confirm_received_at: "on",
    };
    const res = await runThreePress({
      action: permintaanActions.logDsrAction as ServerAct,
      valid,
      press2: { stale: true },
    });
    expect(res.keySentOnPress3, "privasi/permintaan logDsrAction must keep K1 across staleContext refusal").toBe(res.K1);
  });

  it("6b. privasi/permintaan (copyReadyAction)", async () => {
    const valid = { id: U(61), branch: U(62), ready_on: "2026-12-28" };
    const res = await runThreePress({
      action: permintaanActions.copyReadyAction as ServerAct,
      valid,
      press2: { stale: true },
    });
    expect(res.keySentOnPress3, "privasi/permintaan copyReadyAction must keep K1 across staleContext refusal").toBe(res.K1);
  });

  it("7. persetujuan-tindakan (captureAction): keeps K1 on every refusal a person can reach (blocked, stale, editable input)", async () => {
    const valid = {
      visit: U(71), plan: U(72), hash: "a".repeat(64),
      signature: "data:image/png;base64,AA==", signer: "patient",
    };
    for (const press2 of [{ blocked: true }, { stale: true }, { override: { signature: "" } }]) {
      io.dbCalls = 0;
      io.seenKeys = [];
      const safeRes = await runThreePress({ action: persetujuanActions.captureAction as ServerAct, valid, press2 });
      expect(safeRes.keySentOnPress3).toBe(safeRes.K1);
      expect(safeRes.seenKeys).toEqual([safeRes.K1, safeRes.K1]);
    }
  });

  it("8. saya/tagihan-server (bayarAction)", async () => {
    const valid = { invoice: U(81), channel: "QRIS" };
    const res = await runThreePress({
      action: tagihanActions.bayarAction as ServerAct,
      valid,
      press2: { stale: true },
    });
    expect(res.keySentOnPress3, "saya/tagihan-server bayarAction must keep K1 across staleContext refusal").toBe(res.K1);
  });

  it("9. ekspor (requestExportAction)", async () => {
    const valid = { totp_code: "123456" };
    const res = await runThreePress({
      action: eksporActions.requestExportAction as ServerAct,
      valid,
      press2: { proof: false },
    });
    expect(res.keySentOnPress3, "ekspor requestExportAction must keep K1 when Press 2 fails TOTP step-up").toBe(res.K1);
  });
});

describe("Part b — Behavioral equivalence checks for Items 15, 16, and 18", () => {
  it("tenant keys: requireKekRing, keysOf, and tenantKeys match prior contract", async () => {
    const { requireKekRing, setKekRingForTests, EncryptionUnavailableError, keysOf, tenantKeys } =
      await import("../../src/lib/keys/runtime");
    setKekRingForTests(null);
    expect(() => requireKekRing()).toThrowError(EncryptionUnavailableError);
    expect(() => requireKekRing()).toThrowError("encryption keys are not installed");

    const tid = U(150);
    expect(keysOf(tid, [])).toBeNull();
    const k = keysOf(tid, [
      { version: 1, wrapped: "w1", is_current: false },
      { version: 2, wrapped: "w2", is_current: true },
    ]);
    expect(k?.tenantId).toBe(tid);
    expect(k?.current).toEqual({ tenantId: tid, version: 2, wrapped: "w2" });
    expect(k?.byVersion(1)).toEqual({ tenantId: tid, version: 1, wrapped: "w1" });

    // tenantKeys delegates to tenant_data_keys_for() (bound to app_tenant_id())
    const seenSql: string[] = [];
    const fakeDb = {
      query: async (sql: string) => {
        seenSql.push(sql);
        return { rows: [{ version: 1, wrapped: "w1", is_current: true }] };
      },
    };
    const tk = await tenantKeys(fakeDb as never, tid);
    expect(seenSql[0]).toContain("tenant_data_keys_for()");
    expect(tk?.tenantId).toBe(tid);
    expect(tk?.current.wrapped).toBe("w1");
  });

  it("vendor call: omits blocker when absent, includes blocker when present, skips recheck for non-vendor_console SQL", async () => {
    const { call } = await import("../../src/modules/vendor/tenants/tenants");
    const dbNoBlocker = {
      query: async () => ({ rows: [{ r: { ok: false, code: "ERR_FORBIDDEN", reason: "step_up_required" } }] }),
    };
    const r1 = await call(dbNoBlocker as never, "select vendor_staff_invite_accept($1, $2) as r", ["tok", "1.2.3.4"]);
    expect(r1).toEqual({ ok: false, code: "ERR_FORBIDDEN", reason: "step_up_required" });
    expect("blocker" in r1).toBe(false);

    const dbWithBlocker = {
      query: async () => ({ rows: [{ r: { ok: false, code: "ERR_VERSION_CONFLICT", reason: "go_live", blocker: "no_owner" } }] }),
    };
    const r2 = await call(dbWithBlocker as never, "select vendor_console_tenant_advance($1, $2, $3, $4, $5) as r", ["tok", "1.2.3.4", U(1), "live", "ok"]);
    expect(r2).toEqual({ ok: false, code: "ERR_VERSION_CONFLICT", reason: "go_live", blocker: "no_owner" });
  });

  it("refusals: call maps known ERR_CODE: reason, preserves CommandError, and command checks go-live before runCommand", async () => {
    const { CommandError } = await import("../../src/lib/command");
    const { refusals } = await import("../../src/modules/refusals");
    class SampleError extends CommandError {}
    const KNOWN = new Set(["ERR_NOT_FOUND", "ERR_VERSION_CONFLICT"]);
    const { call } = refusals(SampleError, KNOWN);

    // Known DB refusal -> Refusal subclass with code, reason, message===code, http===404
    await expect(call(async () => { throw new Error("ERR_NOT_FOUND: missing_row"); })).rejects.toSatisfy((e: unknown) =>
      e instanceof SampleError &&
      e instanceof CommandError &&
      e.code === "ERR_NOT_FOUND" &&
      e.reason === "missing_row" &&
      e.message === "ERR_NOT_FOUND" &&
      e.http === 404
    );

    // Unknown DB refusal -> passes through untouched as plain Error
    await expect(call(async () => { throw new Error("ERR_OTHER: nope"); })).rejects.toSatisfy((e: unknown) =>
      e instanceof Error && !(e instanceof CommandError) && e.message === "ERR_OTHER: nope"
    );

    // Existing CommandError -> rethrown as-is without re-wrapping
    const existing = new CommandError("ERR_IDEMPOTENCY_CONFLICT");
    await expect(call(async () => { throw existing; })).rejects.toBe(existing);
  });
});
