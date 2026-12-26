// Opening-data import strict parser, BigInt arithmetic, canonical fingerprints & dry-run validator (PR-85, DATA-58, MIG-3; T-128).
// - Strictly BigInt integer rupiah parsing (no Number coercion on decimals/aggregates, max 10^12 per row).
// - Deterministic exact remaining-session allocation (sum === paidRemaining with 0 drift).
// - Tenant-keyed HMAC-SHA256 source_key_hash + nik_hash + sorted-key canonical_payload_sha256.
// - Safe allowlisted error codes ONLY (zero raw cell values, filenames, NIK, phone, or patient names in errors/summaries).
// - Bounded pilot batch cap (<= 2,000 rows per atomic apply transaction). // lazy: >2,000 rows requires chunk state machine
import { createHash, createHmac } from "node:crypto";

export const MAX_BATCH_ROWS = 2_000;
export const MAX_ROW_RUPIAH = BigInt("1000000000000");
// Canonical package session bound from migration 0091 (package_contents 20x50, package_sessions.seq between 1 and 1000).
export const MAX_PACKAGE_SESSIONS = 1_000;

export const IMPORT_ENTITIES = [
  "patients",
  "packages",
  "balances",
  "receivables",
  "booking_dps",
  "treatments", // PF-3: what the old system did, read only as "Dari sistem lama"
  "appointments", // PF-3: the booked days still to come
] as const;
export type ImportEntityKind = (typeof IMPORT_ENTITIES)[number];

export type ImportErrorCode =
  | "batch_empty"
  | "batch_too_large"
  | "invalid_source_system"
  | "invalid_cutover_date"
  | "missing_external_id"
  | "duplicate_external_id_in_batch"
  | "duplicate_nik_in_batch"
  | "invalid_name"
  | "invalid_birth_date"
  | "invalid_sex"
  | "invalid_nik"
  | "invalid_phone"
  | "invalid_amount"
  | "amount_out_of_range"
  | "invalid_branch_code"
  | "unknown_patient_ref"
  | "unknown_catalog_code"
  | "invalid_session_counts"
  | "overcollected_package"
  | "invalid_expiry_date"
  | "invalid_due_date"
  | "invalid_last_visit"
  | "invalid_visit_count"
  | "allergy_too_long"
  | "note_too_long"
  | "package_rows_differ"
  | "package_money_mixed"
  | "invalid_treatment_date"
  | "invalid_treatment"
  | "invalid_performer"
  | "invalid_appointment_date"
  | "invalid_appointment_time"
  | "duplicate_appointment"
  | "unknown_deposit_ref"
  | "deposit_used_twice";

export type RowIssue = {
  entity: ImportEntityKind;
  rowNo: number;
  code: ImportErrorCode;
};

const SOURCE_SYSTEM = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const INT_RUPIAH = /^[0-9]{1,13}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EXT_ID = /^[A-Za-z0-9_.:/-]{1,120}$/;
const NIK_16 = /^[0-9]{16}$/;
const HHMM = /^([01]\d|2[0-3]):(00|15|30|45)$/; // the quarter hours of Buat Janji
const MAX_NOTE = 500;
const PHONE_E164 = /^\+[1-9][0-9]{7,14}$/;

export function isValidIsoDate(s: string | null | undefined): s is string {
  if (!s || !ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function parseRupiahBigInt(
  raw: string | number | bigint | null | undefined,
): { ok: true; value: bigint } | { ok: false; code: "invalid_amount" | "amount_out_of_range" } {
  if (raw === null || raw === undefined) return { ok: false, code: "invalid_amount" };
  let s: string;
  if (typeof raw === "bigint") {
    s = raw.toString();
  } else if (typeof raw === "number") {
    if (!Number.isSafeInteger(raw)) return { ok: false, code: "invalid_amount" };
    s = String(raw);
  } else {
    s = raw.trim();
  }
  if (!INT_RUPIAH.test(s)) return { ok: false, code: "invalid_amount" };
  const val = BigInt(s);
  if (val < BigInt("0") || val > MAX_ROW_RUPIAH) return { ok: false, code: "amount_out_of_range" };
  return { ok: true, value: val };
}

// Exact deterministic integer allocation across remaining unredeemed sessions (0 rupiah drift).
export function allocateRemainingSessions(paidRemaining: bigint, remainingCount: number): bigint[] {
  if (
    paidRemaining < BigInt("0") ||
    !Number.isSafeInteger(remainingCount) ||
    remainingCount < 1 ||
    remainingCount > MAX_PACKAGE_SESSIONS
  ) {
    throw new RangeError("invalid_session_allocation");
  }
  const count = BigInt(remainingCount);
  const base = paidRemaining / count;
  const rem = Number(paidRemaining % count);
  const out: bigint[] = [];
  for (let i = 0; i < remainingCount; i++) {
    out.push(i < rem ? base + BigInt("1") : base);
  }
  return out;
}

function assertHmacKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.byteLength < 32) {
    throw new RangeError("tenantHmacKey must be a Buffer of at least 32 bytes");
  }
}

export function computeSourceKeyHash(
  tenantHmacKey: Buffer,
  sourceSystem: string,
  entity: ImportEntityKind,
  externalId: string,
): string {
  assertHmacKey(tenantHmacKey);
  const norm = `${sourceSystem.trim().toLowerCase()}|${entity}|${externalId.trim()}`;
  return createHmac("sha256", tenantHmacKey).update(norm, "utf8").digest("hex");
}

export function computeNikHash(tenantHmacKey: Buffer, nik: string): string {
  assertHmacKey(tenantHmacKey);
  return createHmac("sha256", tenantHmacKey).update(`nik|${nik.trim()}`, "utf8").digest("hex");
}

function canonicalStringify(v: unknown): string {
  if (v === null || typeof v !== "object") {
    return typeof v === "bigint" ? JSON.stringify(v.toString()) : JSON.stringify(v);
  }
  if (Array.isArray(v)) {
    return `[${v.map(canonicalStringify).join(",")}]`;
  }
  const obj = v as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(",")}}`;
}

export function computeCanonicalPayloadSha256(row: Record<string, unknown>): string {
  return createHash("sha256").update(canonicalStringify(row), "utf8").digest("hex");
}

// ── Raw input row shapes (synthetic Numa-shaped opening data) ──
export type RawPatientRow = {
  externalId: string;
  fullName: string;
  birthDate: string;
  sex: string;
  nik?: string | null;
  phone?: string | null;
  branchCode: string;
  // PF-3, all optional: absent or empty leaves the row (and its digests) exactly as before
  lastVisit?: string | null;
  visits?: number | null;
  allergy?: string | null; // several with a semicolon between them
  note?: string | null;
};

// Several rows with the same externalId are one package with several treatments (PF-3), one row per catalogCode. Its money stands on the
// first row only (the others empty: spread over all sessions left) or on every row (each its own part).
export type RawPackageRow = {
  externalId: string;
  patientExternalId: string;
  branchCode: string;
  catalogCode: string;
  totalSessions: number;
  historicalUsedCount: number;
  contractValueIdr: string;
  paidValueIdr: string;
  usedValueIdr: string;
  expiresOn?: string | null;
};

export type RawBalanceRow = {
  externalId: string;
  patientExternalId: string;
  branchCode: string;
  amountIdr: string;
};

export type RawReceivableRow = {
  externalId: string;
  patientExternalId: string;
  branchCode: string;
  amountIdr: string;
  dueOn: string;
};

export type RawBookingDpRow = {
  externalId: string;
  patientExternalId: string;
  branchCode: string;
  amountIdr: string;
};

export type RawTreatmentRow = {
  patientExternalId: string;
  branchCode: string;
  treatedOn: string;
  treatment: string;
  performer?: string | null; // a name as the old system wrote it: that person may be gone
};

export type RawAppointmentRow = {
  patientExternalId: string;
  branchCode: string;
  date: string;
  time: string;
  catalogCode: string;
  performer?: string | null; // the name in Data Staf; empty: whoever is free
  depositExternalId?: string | null; // a row of bookingDps in this batch
};

export type ImportBatchInput = {
  sourceSystem: string;
  cutoverDate: string;
  tenantHmacKey: Buffer;
  knownBranchCodes: ReadonlySet<string>;
  knownServiceCodes: ReadonlySet<string>;
  existingPatientExternalIds?: ReadonlySet<string>;
  patients: RawPatientRow[];
  packages: RawPackageRow[];
  balances: RawBalanceRow[];
  receivables: RawReceivableRow[];
  bookingDps: RawBookingDpRow[];
  treatments?: RawTreatmentRow[];
  appointments?: RawAppointmentRow[];
};

export type NormalizedRow = {
  entity: ImportEntityKind;
  rowNo: number;
  sourceKeyHash: string;
  canonicalPayloadSha256: string;
  nikHash?: string | null;
  branchCode: string;
  amountIdr: bigint;
  payload: Record<string, unknown>;
};

export type ReconciliationSummary = {
  cutoverDate: string;
  totalRows: number;
  counts: Record<ImportEntityKind, number>;
  totalsIdr: {
    packagesPaidRemaining: string;
    balances: string;
    receivables: string;
    bookingDps: string;
    totalLiabilities: string;
    totalAssets: string;
  };
  byBranch: Record<
    string,
    {
      packagesPaidRemaining: string;
      balances: string;
      receivables: string;
      bookingDps: string;
    }
  >;
  validatedManifestSha256: string;
};

export type DryRunResult =
  | { ok: true; rows: NormalizedRow[]; summary: ReconciliationSummary }
  | { ok: false; issues: RowIssue[] };

export function dryRunValidateImport(input: ImportBatchInput): DryRunResult {
  assertHmacKey(input.tenantHmacKey);
  const issues: RowIssue[] = [];
  const sourceSystem = (input.sourceSystem ?? "").trim().toLowerCase();
  if (!SOURCE_SYSTEM.test(sourceSystem)) {
    issues.push({ entity: "patients", rowNo: 0, code: "invalid_source_system" });
  }
  if (!isValidIsoDate(input.cutoverDate)) {
    // alone: every date is measured against it, so the rows cannot be judged without it
    return { ok: false, issues: [...issues, { entity: "patients", rowNo: 0, code: "invalid_cutover_date" }] };
  }

  const totalRaw =
    input.patients.length +
    input.packages.length +
    input.balances.length +
    input.receivables.length +
    input.bookingDps.length +
    (input.treatments?.length ?? 0) +
    (input.appointments?.length ?? 0);

  if (totalRaw === 0) {
    return { ok: false, issues: [{ entity: "patients", rowNo: 0, code: "batch_empty" }] };
  }
  if (totalRaw > MAX_BATCH_ROWS) {
    return { ok: false, issues: [{ entity: "patients", rowNo: 0, code: "batch_too_large" }] };
  }

  const knownBranches = new Set([...input.knownBranchCodes].map((c) => c.trim().toUpperCase()));
  const knownServices = new Set([...input.knownServiceCodes].map((c) => c.trim().toUpperCase()));

  const normalized: NormalizedRow[] = [];
  const seenKeys = new Set<string>();
  const seenNiks = new Set<string>();
  const batchPatientIds = new Set<string>(
    [...(input.existingPatientExternalIds ?? [])].map((id) => id.trim()),
  );

  const branchTotals = new Map<string, { pkg: bigint; bal: bigint; rec: bigint; dp: bigint }>();
  const addBranch = (code: string) => {
    let entry = branchTotals.get(code);
    if (!entry) {
      entry = { pkg: BigInt("0"), bal: BigInt("0"), rec: BigInt("0"), dp: BigInt("0") };
      branchTotals.set(code, entry);
    }
    return entry;
  };

  let sumPkg = BigInt("0");
  let sumBal = BigInt("0");
  let sumRec = BigInt("0");
  let sumDp = BigInt("0");

  const checkKey = (entity: ImportEntityKind, rowNo: number, extId: string): string | null => {
    const clean = (extId ?? "").trim();
    if (!EXT_ID.test(clean)) {
      issues.push({ entity, rowNo, code: "missing_external_id" });
      return null;
    }
    const h = computeSourceKeyHash(input.tenantHmacKey, sourceSystem, entity, clean);
    if (seenKeys.has(h)) {
      issues.push({ entity, rowNo, code: "duplicate_external_id_in_batch" });
      return null;
    }
    seenKeys.add(h);
    return h;
  };

  // 1. Patients
  input.patients.forEach((p, idx) => {
    const rowNo = idx + 1;
    const keyHash = checkKey("patients", rowNo, p.externalId);
    const branchCode = (p.branchCode ?? "").trim().toUpperCase();
    if (!knownBranches.has(branchCode)) issues.push({ entity: "patients", rowNo, code: "invalid_branch_code" });
    const fullName = (p.fullName ?? "").trim();
    if (fullName.length < 2 || fullName.length > 150) issues.push({ entity: "patients", rowNo, code: "invalid_name" });
    if (!isValidIsoDate(p.birthDate) || p.birthDate > input.cutoverDate) {
      issues.push({ entity: "patients", rowNo, code: "invalid_birth_date" });
    }
    const sex = (p.sex ?? "").trim().toLowerCase();
    if (sex !== "male" && sex !== "female") issues.push({ entity: "patients", rowNo, code: "invalid_sex" });
    const nik = p.nik?.trim() || null;
    let nikHash: string | null = null;
    if (nik !== null) {
      if (!NIK_16.test(nik)) {
        issues.push({ entity: "patients", rowNo, code: "invalid_nik" });
      } else {
        nikHash = computeNikHash(input.tenantHmacKey, nik);
        if (seenNiks.has(nikHash)) {
          issues.push({ entity: "patients", rowNo, code: "duplicate_nik_in_batch" });
        } else {
          seenNiks.add(nikHash);
        }
      }
    }
    const phone = p.phone?.trim() || null;
    if (phone !== null && !PHONE_E164.test(phone)) issues.push({ entity: "patients", rowNo, code: "invalid_phone" });

    const lastVisit = p.lastVisit?.trim() || null;
    const visits = p.visits ?? null;
    const allergy = p.allergy?.trim() || null;
    const note = p.note?.trim() || null;
    if (lastVisit !== null && (!isValidIsoDate(lastVisit) || lastVisit > input.cutoverDate || lastVisit < p.birthDate)) {
      issues.push({ entity: "patients", rowNo, code: "invalid_last_visit" });
    }
    if (visits !== null && (!Number.isSafeInteger(visits) || visits < 0 || visits > 9_999)) {
      issues.push({ entity: "patients", rowNo, code: "invalid_visit_count" });
    }
    if (allergy !== null && allergy.length > MAX_NOTE) issues.push({ entity: "patients", rowNo, code: "allergy_too_long" });
    if (note !== null && note.length > MAX_NOTE) issues.push({ entity: "patients", rowNo, code: "note_too_long" });
    const history = lastVisit === null && visits === null && allergy === null && note === null ? {} : { history: { lastVisit, visits, allergy, note } };

    if (keyHash) {
      batchPatientIds.add(p.externalId.trim());
      const payload = { fullName, birthDate: p.birthDate, sex, nik, phone, branchCode, ...history };
      normalized.push({
        entity: "patients",
        rowNo,
        sourceKeyHash: keyHash,
        canonicalPayloadSha256: computeCanonicalPayloadSha256(payload),
        nikHash,
        branchCode,
        amountIdr: BigInt("0"),
        payload,
      });
    }
  });

  // 2. Packages: the rows of one kode together
  const packageGroups = new Map<string, { row: RawPackageRow; rowNo: number }[]>();
  input.packages.forEach((row, idx) => {
    const id = (row.externalId ?? "").trim() || `row:${idx}`;
    const g = packageGroups.get(id);
    if (g) g.push({ row, rowNo: idx + 1 });
    else packageGroups.set(id, [{ row, rowNo: idx + 1 }]);
  });
  for (const group of packageGroups.values()) {
    const { row: pk, rowNo } = group[0];
    const before = issues.length;
    const issue = (code: ImportErrorCode, at = rowNo) => issues.push({ entity: "packages", rowNo: at, code });
    const keyHash = checkKey("packages", rowNo, pk.externalId);
    const branchCode = (pk.branchCode ?? "").trim().toUpperCase();
    const patient = (pk.patientExternalId ?? "").trim();
    if (!knownBranches.has(branchCode)) issue("invalid_branch_code");
    if (!batchPatientIds.has(patient)) issue("unknown_patient_ref");
    if (pk.expiresOn && !isValidIsoDate(pk.expiresOn)) issue("invalid_expiry_date");

    const several = group.length > 1;
    const blank = (r: RawPackageRow) => [r.contractValueIdr, r.paidValueIdr, r.usedValueIdr].every((x) => !String(x ?? "").trim());
    const once = several && group.slice(1).every((g) => blank(g.row));
    const codes = new Set<string>();
    const lines: { code: string; remaining: number; amount: bigint }[] = [];
    let total = 0;
    let usedCount = 0;
    let paidRemaining = BigInt("0");
    for (const [i, { row: r, rowNo: at }] of group.entries()) {
      const code = (r.catalogCode ?? "").trim().toUpperCase();
      if (!knownServices.has(code)) issue("unknown_catalog_code", at);
      if (codes.has(code)) issue("duplicate_external_id_in_batch", at); // the same treatment twice is a row typed twice
      codes.add(code);
      if (i > 0 && ((r.patientExternalId ?? "").trim() !== patient || (r.branchCode ?? "").trim().toUpperCase() !== branchCode || (r.expiresOn && r.expiresOn !== pk.expiresOn))) {
        issue("package_rows_differ", at);
      }
      const counts =
        Number.isSafeInteger(r.totalSessions) && Number.isSafeInteger(r.historicalUsedCount) && r.totalSessions >= 1 && r.totalSessions <= MAX_PACKAGE_SESSIONS &&
        r.historicalUsedCount >= 0 && (several ? r.historicalUsedCount <= r.totalSessions : r.historicalUsedCount < r.totalSessions);
      if (!counts) issue("invalid_session_counts", at);
      const remaining = counts ? r.totalSessions - r.historicalUsedCount : 0;
      total += counts ? r.totalSessions : 0;
      usedCount += counts ? r.historicalUsedCount : 0;
      let amount = BigInt("0");
      if (i > 0 && !once && blank(r)) {
        issue("package_money_mixed", at);
      } else if (i === 0 || !once) {
        const [contract, paid, used] = [r.contractValueIdr, r.paidValueIdr, r.usedValueIdr].map(parseRupiahBigInt);
        for (const x of [contract, paid, used]) if (!x.ok) issue(x.code, at);
        if (contract.ok && paid.ok && used.ok) {
          if (paid.value > contract.value || used.value > paid.value) issue("overcollected_package", at);
          else amount = paid.value - used.value;
          if (several && !once && remaining === 0 && amount > BigInt("0")) issue("invalid_session_counts", at); // money left on a treatment that is used up
        }
      }
      paidRemaining += amount;
      if (remaining > 0) lines.push({ code, remaining, amount });
    }
    const remainingCount = lines.reduce((n, l) => n + l.remaining, 0);
    if (issues.length > before || !keyHash) continue;
    if (total > MAX_PACKAGE_SESSIONS || remainingCount < 1) {
      issue("invalid_session_counts");
      continue;
    }
    if (paidRemaining <= BigInt("0")) {
      issue("invalid_amount");
      continue;
    }
    if (once) {
      // the exact spread over every session left, cut along the treatments
      const all = allocateRemainingSessions(paidRemaining, remainingCount);
      let at = 0;
      for (const l of lines) {
        l.amount = all.slice(at, at + l.remaining).reduce((n, x) => n + x, BigInt("0"));
        at += l.remaining;
      }
    }
    sumPkg += paidRemaining;
    addBranch(branchCode).pkg += paidRemaining;
    const payload = {
      patientExternalId: patient,
      branchCode,
      catalogCode: lines[0].code,
      totalSessions: total,
      historicalUsedCount: usedCount,
      remainingCount,
      paidRemainingIdr: paidRemaining.toString(),
      sessionAllocationsIdr: lines.flatMap((l) => allocateRemainingSessions(l.amount, l.remaining)).map((x) => x.toString()),
      expiresOn: pk.expiresOn ?? null,
      ...(lines.length > 1 ? { lines: lines.map((l) => ({ code: l.code, remaining: l.remaining, amount: l.amount.toString() })) } : {}),
    };
    normalized.push({
      entity: "packages",
      rowNo,
      sourceKeyHash: keyHash,
      canonicalPayloadSha256: computeCanonicalPayloadSha256(payload),
      branchCode,
      amountIdr: paidRemaining,
      payload,
    });
  }

  // 3. Balances
  input.balances.forEach((b, idx) => {
    const rowNo = idx + 1;
    const keyHash = checkKey("balances", rowNo, b.externalId);
    const branchCode = (b.branchCode ?? "").trim().toUpperCase();
    if (!knownBranches.has(branchCode)) issues.push({ entity: "balances", rowNo, code: "invalid_branch_code" });
    if (!batchPatientIds.has((b.patientExternalId ?? "").trim())) {
      issues.push({ entity: "balances", rowNo, code: "unknown_patient_ref" });
    }
    const amt = parseRupiahBigInt(b.amountIdr);
    if (!amt.ok || amt.value <= BigInt("0")) {
      issues.push({ entity: "balances", rowNo, code: amt.ok ? "invalid_amount" : amt.code });
    } else if (keyHash) {
      sumBal += amt.value;
      addBranch(branchCode).bal += amt.value;
      const payload = { patientExternalId: b.patientExternalId.trim(), branchCode, amountIdr: amt.value.toString() };
      normalized.push({
        entity: "balances",
        rowNo,
        sourceKeyHash: keyHash,
        canonicalPayloadSha256: computeCanonicalPayloadSha256(payload),
        branchCode,
        amountIdr: amt.value,
        payload,
      });
    }
  });

  // 4. Receivables
  input.receivables.forEach((r, idx) => {
    const rowNo = idx + 1;
    const keyHash = checkKey("receivables", rowNo, r.externalId);
    const branchCode = (r.branchCode ?? "").trim().toUpperCase();
    if (!knownBranches.has(branchCode)) issues.push({ entity: "receivables", rowNo, code: "invalid_branch_code" });
    if (!batchPatientIds.has((r.patientExternalId ?? "").trim())) {
      issues.push({ entity: "receivables", rowNo, code: "unknown_patient_ref" });
    }
    if (!isValidIsoDate(r.dueOn)) issues.push({ entity: "receivables", rowNo, code: "invalid_due_date" });
    const amt = parseRupiahBigInt(r.amountIdr);
    if (!amt.ok || amt.value <= BigInt("0")) {
      issues.push({ entity: "receivables", rowNo, code: amt.ok ? "invalid_amount" : amt.code });
    } else if (keyHash) {
      sumRec += amt.value;
      addBranch(branchCode).rec += amt.value;
      const payload = {
        patientExternalId: r.patientExternalId.trim(),
        branchCode,
        amountIdr: amt.value.toString(),
        dueOn: r.dueOn,
      };
      normalized.push({
        entity: "receivables",
        rowNo,
        sourceKeyHash: keyHash,
        canonicalPayloadSha256: computeCanonicalPayloadSha256(payload),
        branchCode,
        amountIdr: amt.value,
        payload,
      });
    }
  });

  // 5. Booking DPs
  input.bookingDps.forEach((d, idx) => {
    const rowNo = idx + 1;
    const keyHash = checkKey("booking_dps", rowNo, d.externalId);
    const branchCode = (d.branchCode ?? "").trim().toUpperCase();
    if (!knownBranches.has(branchCode)) issues.push({ entity: "booking_dps", rowNo, code: "invalid_branch_code" });
    if (!batchPatientIds.has((d.patientExternalId ?? "").trim())) {
      issues.push({ entity: "booking_dps", rowNo, code: "unknown_patient_ref" });
    }
    const amt = parseRupiahBigInt(d.amountIdr);
    if (!amt.ok || amt.value <= BigInt("0")) {
      issues.push({ entity: "booking_dps", rowNo, code: amt.ok ? "invalid_amount" : amt.code });
    } else if (keyHash) {
      sumDp += amt.value;
      addBranch(branchCode).dp += amt.value;
      const payload = { patientExternalId: d.patientExternalId.trim(), branchCode, amountIdr: amt.value.toString() };
      normalized.push({
        entity: "booking_dps",
        rowNo,
        sourceKeyHash: keyHash,
        canonicalPayloadSha256: computeCanonicalPayloadSha256(payload),
        branchCode,
        amountIdr: amt.value,
        payload,
      });
    }
  });

  // 6. Treatments of the old system. A row has no number of its own there: its key is its content, and the second equal row is the second treatment of that day.
  const seenTreatments = new Map<string, number>();
  (input.treatments ?? []).forEach((t, idx) => {
    const rowNo = idx + 1;
    const issue = (code: ImportErrorCode) => issues.push({ entity: "treatments", rowNo, code });
    const branchCode = (t.branchCode ?? "").trim().toUpperCase();
    const patientExternalId = (t.patientExternalId ?? "").trim();
    const treatment = (t.treatment ?? "").trim().replace(/\s+/g, " ");
    const performer = t.performer?.trim().replace(/\s+/g, " ") || null;
    if (!knownBranches.has(branchCode)) issue("invalid_branch_code");
    if (!batchPatientIds.has(patientExternalId)) issue("unknown_patient_ref");
    if (!isValidIsoDate(t.treatedOn) || t.treatedOn > input.cutoverDate) issue("invalid_treatment_date");
    if (treatment.length < 2 || treatment.length > 160) issue("invalid_treatment");
    if (performer !== null && performer.length > 120) issue("invalid_performer");
    const payload = { patientExternalId, branchCode, treatedOn: t.treatedOn, treatment, performer };
    const content = computeCanonicalPayloadSha256(payload);
    const n = (seenTreatments.get(content) ?? 0) + 1;
    seenTreatments.set(content, n);
    const keyHash = checkKey("treatments", rowNo, `${content}-${n}`);
    if (keyHash) normalized.push({ entity: "treatments", rowNo, sourceKeyHash: keyHash, canonicalPayloadSha256: content, branchCode, amountIdr: BigInt("0"), payload });
  });

  // 7. Appointments. Whether the hour is free is asked of the database (checkOpeningAppointments); here only the cells.
  const deposits = new Map(input.bookingDps.map((d) => [d.externalId.trim(), `${(d.patientExternalId ?? "").trim()}|${(d.branchCode ?? "").trim().toUpperCase()}`]));
  const seenDeposits = new Set<string>();
  const seenAppointments = new Set<string>();
  (input.appointments ?? []).forEach((ap, idx) => {
    const rowNo = idx + 1;
    const issue = (code: ImportErrorCode) => issues.push({ entity: "appointments", rowNo, code });
    const branchCode = (ap.branchCode ?? "").trim().toUpperCase();
    const patientExternalId = (ap.patientExternalId ?? "").trim();
    const catalogCode = (ap.catalogCode ?? "").trim().toUpperCase();
    const performer = ap.performer?.trim().replace(/\s+/g, " ") || null;
    const depositExternalId = ap.depositExternalId?.trim() || null;
    if (!knownBranches.has(branchCode)) issue("invalid_branch_code");
    if (!batchPatientIds.has(patientExternalId)) issue("unknown_patient_ref");
    if (!knownServices.has(catalogCode)) issue("unknown_catalog_code");
    if (!isValidIsoDate(ap.date) || ap.date < input.cutoverDate) issue("invalid_appointment_date");
    if (!HHMM.test(ap.time)) issue("invalid_appointment_time");
    if (performer !== null && performer.length > 120) issue("invalid_performer");
    if (depositExternalId !== null) {
      if (deposits.get(depositExternalId) !== `${patientExternalId}|${branchCode}`) issue("unknown_deposit_ref");
      else if (seenDeposits.has(depositExternalId)) issue("deposit_used_twice");
      seenDeposits.add(depositExternalId);
    }
    const startsAt = `${ap.date}T${ap.time}`;
    const id = computeCanonicalPayloadSha256({ patientExternalId, branchCode, startsAt, catalogCode });
    if (seenAppointments.has(id)) {
      issue("duplicate_appointment");
      return;
    }
    seenAppointments.add(id);
    const keyHash = checkKey("appointments", rowNo, id);
    const payload = { patientExternalId, branchCode, startsAt, catalogCode, performer, depositExternalId };
    if (keyHash) normalized.push({ entity: "appointments", rowNo, sourceKeyHash: keyHash, canonicalPayloadSha256: computeCanonicalPayloadSha256(payload), branchCode, amountIdr: BigInt("0"), payload });
  });

  if (issues.length > 0) return { ok: false, issues };

  const byBranch: ReconciliationSummary["byBranch"] = {};
  for (const code of [...branchTotals.keys()].sort()) {
    const b = branchTotals.get(code)!;
    byBranch[code] = {
      packagesPaidRemaining: b.pkg.toString(),
      balances: b.bal.toString(),
      receivables: b.rec.toString(),
      bookingDps: b.dp.toString(),
    };
  }

  const manifestBasis = {
    sourceSystem,
    cutoverDate: input.cutoverDate,
    rows: normalized.map((r) => ({
      entity: r.entity,
      rowNo: r.rowNo,
      sourceKeyHash: r.sourceKeyHash,
      canonicalPayloadSha256: r.canonicalPayloadSha256,
    })),
  };
  const validatedManifestSha256 = createHash("sha256")
    .update(canonicalStringify(manifestBasis), "utf8")
    .digest("hex");

  return {
    ok: true,
    rows: normalized,
    summary: {
      cutoverDate: input.cutoverDate,
      totalRows: normalized.length,
      counts: {
        patients: input.patients.length,
        packages: packageGroups.size,
        balances: input.balances.length,
        receivables: input.receivables.length,
        booking_dps: input.bookingDps.length,
        treatments: input.treatments?.length ?? 0,
        appointments: input.appointments?.length ?? 0,
      },
      totalsIdr: {
        packagesPaidRemaining: sumPkg.toString(),
        balances: sumBal.toString(),
        receivables: sumRec.toString(),
        bookingDps: sumDp.toString(),
        totalLiabilities: (sumPkg + sumBal + sumDp).toString(),
        totalAssets: sumRec.toString(),
      },
      byBranch,
      validatedManifestSha256,
    },
  };
}
