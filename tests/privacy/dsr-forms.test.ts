// The request forms of /privasi/permintaan (PR-50, UX-30): what they store is what they stored before the page was laid out step by step.
// - every result and reason the officer can pick reaches closeDsr unchanged, from the field names the rendered form has; none is preset
// - the PDF is reduced to its SHA-256 in the browser and has no field of its own; a copy is linked with its own receipt number
// - nextStep opens the step the database accepts next
// - what the browser loads for these forms does not reach node:crypto
// The SQL side (what dsr_close, dsr_link and dsr_confirm_copy_handoff write and refuse) is requests.test.ts.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ close: vi.fn(), link: vi.fn(), confirm: vi.fn(), pick: null as string | null }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/privasi/permintaan" }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  // io.pick stands for the officer's choice: it answers the form's own first empty choice (no DOM library in this repo).
  const useState = (init?: unknown) => {
    if (init === "" && io.pick !== null) { const v = io.pick; io.pick = null; return [v, () => undefined]; }
    return r.useState(init);
  };
  return { ...r, useState };
});
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "owner" } } })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn("db")) }));
vi.mock("../../src/modules/privacy/requests", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/privacy/requests")>()), closeDsr: io.close, linkDsrEvidence: io.link, confirmCopyHandoff: io.confirm,
}));

const { CloseDsrForm, ConfirmCopyHandoffForm, LinkEvidenceForm } = await import("../../src/app/(app)/privasi/permintaan/forms");
const { closeDsrAction, confirmCopyHandoffAction, linkEvidenceAction } = await import("../../src/app/(app)/privasi/permintaan/actions");
const { BASES, evidenceOf, nextStep, outcomesFor } = await import("../../src/app/(app)/privasi/permintaan/model");
const { readPdf } = await import("../../src/app/(app)/privasi/permintaan/pdf-hash");
const { OUTCOME_BASES, OUTCOMES } = await import("../../src/modules/privacy/requests/requests");

const ID = "00000000-0000-7000-8000-0000000000c1";
const COPY = "00000000-0000-7000-8000-0000000000c2";
const ctx = { tenantId: "00000000-0000-7000-8000-0000000000aa", actingRole: "owner", branchId: null } as never;
const day = (d: number) => new Date(Date.UTC(2026, 11, d, 3));
const render = (c: unknown, p: object, pick: string | null = null) => {
  io.pick = pick;
  return renderToStaticMarkup(createElement(c as never, { ctx, id: ID, main: true, ...p } as never));
};
const names = (html: string) => new Set([...html.matchAll(/\sname="([^"]+)"/g)].map((m) => m[1]).filter((n) => !n.startsWith("ctx_")));
/** Posts exactly the fields the rendered form has; a field without a given value fails the test. */
const post = (html: string, values: Record<string, string>) => {
  const f = new FormData();
  for (const n of names(html)) {
    expect(values, `field ${n}`).toHaveProperty(n);
    f.set(n, values[n]);
  }
  return f;
};
beforeEach(() => { for (const m of [io.close, io.link, io.confirm]) m.mockReset().mockResolvedValue(undefined); });

describe("Tutup permintaan stores the same result and reason", () => {
  const access = { identityVerifiedAt: day(1), right: "access", correctionScope: null };
  it("offers every result with the reasons it had, each reason once", () => {
    expect(BASES).toEqual({
      fulfilled: ["fulfilled_delivered", "fulfilled_corrected", "fulfilled_consent_withdrawn", "fulfilled_restricted"],
      partially_fulfilled: ["partial_medical_record_retention_pmk24_2022", "partial_demographic_edit_pending", "partial_subset_applied"],
      refused: ["refused_medical_record_retention_pmk24_2022", "refused_statutory_tax_accounting_retention", "refused_demographic_edit_unavailable", "refused_unverifiable_or_unauthorized", "refused_no_matching_data"],
      withdrawn: ["withdrawn_by_requester"],
    });
    expect(Object.values(BASES).flat().sort()).toEqual([...OUTCOME_BASES].sort());
  });

  it("starts with no result and no reason", async () => {
    const html = render(CloseDsrForm, { detail: access });
    expect(html).toContain("Pilih hasil");
    expect(names(html)).toEqual(new Set(["id", "outcome"]));
    const s = await closeDsrAction({}, post(html, { id: ID, outcome: "" }));
    expect(s.error).toBeTruthy();
    expect(io.close).not.toHaveBeenCalled();
  });

  it.each(OUTCOMES.flatMap((o) => BASES[o].map((b) => [o, b] as const)))("%s with %s", async (outcome, basisCode) => {
    const html = render(CloseDsrForm, { detail: access }, outcome);
    const s = await closeDsrAction({}, post(html, {
      id: ID, outcome, outcome_basis_code: basisCode, outcome_note: "Catatan",
      withdrawal_source: "phone", withdrawal_attestation: "Pemohon membatalkan",
      delivery_channel: "email", delivery_confirmed_at: "2026-12-02T10:00:05", delivery_ref: "TT-01",
    }));
    expect(s.error).toBeUndefined();
    expect(io.close.mock.calls).toEqual([["db", ID, outcome === "withdrawn"
      ? { outcome, basisCode, note: "Catatan", withdrawalSource: "phone", withdrawalAttestation: "Pemohon membatalkan" }
      : { outcome, basisCode, note: "Catatan", deliveryChannel: "email", deliveryConfirmedAt: new Date("2026-12-02T03:00:05Z"), deliveryRef: "TT-01" }]]);
  });

  it("a copy that was handed over fills the answer in: the time, the receipt number and the reason, once", async () => {
    const html = render(CloseDsrForm, { detail: access, given: { at: "2026-12-02T10:00:00", ref: "SR-2026-01" } }, "fulfilled");
    expect(html).toMatch(/name="delivery_ref"[^>]*value="SR-2026-01"/);
    expect(html).toMatch(/name="delivery_confirmed_at"[^>]*value="2026-12-02T10:00:00"|value="2026-12-02T10:00:00"[^>]*name="delivery_confirmed_at"/);
    const reason = (x: string) => /<input[^>]*name="outcome_basis_code"[^>]*>/.exec(x)?.[0] ?? "";
    expect(reason(html)).toContain('value="fulfilled_delivered"');
    expect(reason(render(CloseDsrForm, { detail: access }, "fulfilled"))).not.toContain("fulfilled_delivered");
  });

  it("an unverified request offers the withdrawal only; erasure and an identity correction are never offered as fulfilled", () => {
    const offered = (d: object) => outcomesFor(d as never);
    expect(offered(access)).toEqual([...OUTCOMES]);
    expect(offered({ ...access, identityVerifiedAt: null })).toEqual(["withdrawn"]);
    expect(offered({ ...access, right: "erasure" })).not.toContain("fulfilled");
    expect(offered({ ...access, right: "correction", correctionScope: "demographic" })).not.toContain("fulfilled");
    expect(offered({ ...access, right: "correction", correctionScope: "clinical" })).toContain("fulfilled");
  });
});

describe("evidence", () => {
  const none = { recordCopies: [], unconfirmedRecordCopies: [], recordVersions: [], recordCorrections: [], recordAddenda: [], consentWithdrawals: [] };
  const copy = { id: COPY, requestedAt: day(1), recordCount: 1, handedOffAt: day(2), handoffRef: "SR-2026-01" };

  it("the hand-over stores the copy, the PDF's fingerprint, the way, the time and the receipt number; the PDF has no field", async () => {
    const html = render(ConfirmCopyHandoffForm, { verifiedAt: day(1), copies: [{ id: COPY, requestedAt: day(1), recordCount: 1 }] });
    expect(html).toMatch(/type="file"/);
    expect(names(html)).toEqual(new Set(["id", "copy_request_id", "artifact_sha256", "handoff_channel", "handed_off_at", "handoff_ref"]));
    const bytes = Buffer.from("%PDF-1.7 salinan sintetis");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    expect(await readPdf(new Blob([bytes]))).toEqual({ sha256 });
    expect(await readPdf(new Blob(["bukan pdf"]))).toHaveProperty("error");
    const s = await confirmCopyHandoffAction({}, post(html, { id: ID, copy_request_id: COPY, artifact_sha256: sha256, handoff_channel: "in_person", handed_off_at: "2026-12-02T10:00:00", handoff_ref: "SR-2026-01" }));
    expect(s.error).toBeUndefined();
    expect(io.confirm.mock.calls).toEqual([["db", ID, { copyRequestId: COPY, artifactSha256: sha256, channel: "in_person", handedOffAt: day(2), handoffRef: "SR-2026-01" }]]);
  });

  it("0355: a checked copy whose file the app knows asks for no file, and posts none", async () => {
    const html = render(ConfirmCopyHandoffForm, { fileKnown: true, verifiedAt: day(1), copies: [{ id: COPY, requestedAt: day(1), recordCount: 1 }] });
    expect(html).not.toMatch(/type="file"/);
    io.confirm.mockClear();
    const s = await confirmCopyHandoffAction({}, post(html, { id: ID, copy_request_id: COPY, handoff_channel: "in_person", handed_off_at: "2026-12-02T10:00:00", handoff_ref: "SR-2026-01" }));
    expect(s.error).toBeUndefined();
    expect(io.confirm.mock.calls[0][2]).toMatchObject({ copyRequestId: COPY, artifactSha256: null });
  });

  it("a copy is linked with the receipt number it was handed over with", async () => {
    const items = evidenceOf({ ...none, recordCopies: [copy] } as never, []);
    const html = render(LinkEvidenceForm, { items });
    expect(html).toMatch(/name="handoff_ref"[^>]*value="SR-2026-01"/);
    const s = await linkEvidenceAction({}, post(html, { id: ID, link_kind: "record_copy", link_id: COPY, handoff_ref: "SR-2026-01" }));
    expect(s.error).toBeUndefined();
    expect(io.link.mock.calls).toEqual([["db", ID, { kind: "record_copy", linkId: COPY, handoffRef: "SR-2026-01", addressesRequest: false }]]);
    expect(evidenceOf({ ...none, recordCopies: [copy] } as never, [{ kind: "record_copy", linkId: COPY }])).toEqual([]);
  });

  it("a correction still asks the officer to confirm that it answers the request; an addendum the same", async () => {
    const items = evidenceOf({ ...none, recordAddenda: [{ id: COPY, seq: 2, createdAt: day(2) }] } as never, []);
    const html = render(LinkEvidenceForm, { items });
    expect(html).toMatch(/<input[^>]*name="addresses_request"[^>]*>/);
    await linkEvidenceAction({}, post(html, { id: ID, link_kind: "record_addendum", link_id: COPY, addresses_request: "on" }));
    expect(io.link.mock.calls).toEqual([["db", ID, { kind: "record_addendum", linkId: COPY, handoffRef: null, addressesRequest: true }]]);
  });

  it("two candidates: none is chosen for the officer", () => {
    const items = evidenceOf({ ...none, recordCopies: [copy, { ...copy, id: ID, handoffRef: "SR-2" }] } as never, []);
    expect(render(LinkEvidenceForm, { items })).not.toContain('name="handoff_ref"');
  });
});

describe("nextStep", () => {
  const d = { state: "in_progress", patientId: ID, identityVerifiedAt: day(1), right: "access", correctionScope: null, links: [], restrictionStatuses: [] };
  const o = { recordCopies: [], consentWithdrawals: [] };
  const step = (dd: object = {}, oo: object = {}) => nextStep({ ...d, ...dd } as never, { ...o, ...oo } as never);
  it("follows the order the database checks", () => {
    expect(step({ state: "closed" })).toBeNull();
    expect(step({ identityVerifiedAt: null, patientId: null })).toBe("pasien");
    expect(step({ identityVerifiedAt: null })).toBe("identitas");
    expect(step()).toBe("salinan");
    expect(step({}, { recordCopies: [{}] })).toBe("bukti");
    expect(step({ links: [{ clusterValid: true }] })).toBe("tutup");
    expect(step({ links: [{ clusterValid: true }, { clusterValid: false }] })).toBeNull(); // dsr_close: cluster_changed, whatever else is linked
    expect(step({ patientId: null })).toBe("tutup");
    expect(step({ right: "erasure" })).toBe("bukti"); // partly fulfilled needs a withdrawn consent; a refusal is reached below it
    expect(step({ right: "correction", correctionScope: "demographic" })).toBe("tutup");
    expect(step({ right: "consent_withdrawal" })).toBe("bukti");
    expect(step({ right: "restriction", restrictionStatuses: [{ status: "still_active" }] })).toBe("bukti");
    expect(step({ right: "restriction", restrictionStatuses: [{ status: "already_inactive" }] })).toBe("tutup");
  });
});

describe("the open step on the page", () => {
  const none = { recordCopies: [], unconfirmedRecordCopies: [], recordVersions: [], recordCorrections: [], recordAddenda: [], consentWithdrawals: [] };
  const copy = (id: string, ref: string) => ({ id, requestedAt: day(1), recordCount: 1, handedOffAt: day(2), handoffRef: ref });
  const page = async (clusterValid: boolean) => {
    const { RequestDetailView } = await import("../../src/app/(app)/privasi/permintaan/view");
    const detail = {
      id: ID, now: day(3), right: "access", correctionScope: null, requester: "patient", channel: "in_person", patientId: ID, mrn: "RM-1", receivedAt: day(1), state: "in_progress",
      identityVerifiedAt: day(1), identityMethod: "ktp_in_person", assignedTo: null, assigneeName: null, assigneeActive: false, hasClinicalRecords: true, restrictionStatuses: [], officers: [], outcome: null,
      links: [{ id: "l", kind: "record_copy", linkId: COPY, handoffRef: "SR-1", clusterValid, purpose: null, createdAt: day(2) }],
    };
    return renderToStaticMarkup(createElement(RequestDetailView, { detail, options: { ...none, recordCopies: [copy(ID, "SR-2")], unconfirmedRecordCopies: [copy(COPY, "")] }, copy: { branches: [], old_copies: [COPY], task: null }, ctx } as never));
  };
  it("a copy goes out only after its check: a new one needs a task, an unchecked task can move, a checked one opens the hand-over", async () => {
    const { RequestDetailView } = await import("../../src/app/(app)/privasi/permintaan/view");
    const detail = { id: ID, now: day(3), right: "access", correctionScope: null, requester: "patient", channel: "in_person", patientId: ID, mrn: "RM-1", receivedAt: day(1), state: "in_progress", identityVerifiedAt: day(1),
      identityMethod: "ktp_in_person", assignedTo: null, assigneeName: null, assigneeActive: false, hasClinicalRecords: true, restrictionStatuses: [], officers: [], outcome: null, links: [] };
    const html = (c: object) => renderToStaticMarkup(createElement(RequestDetailView, { detail, options: { ...none, unconfirmedRecordCopies: [copy(COPY, "")] }, ctx,
      copy: { branches: [{ id: "b1", name: "Kemang" }, { id: "b2", name: "Bintaro" }], old_copies: [], task: null, ...c } } as never));
    const task = { id: "t", branch_id: "b1", branch_name: "Kemang", sent_at: day(2).toISOString(), approved_at: null, approved_by: null, copy_request_id: null };
    const has = (s: string) => [s.includes('aria-label="Teruskan ke cabang"'), s.includes("Pindahkan ke cabang lain"), s.includes('aria-label="Konfirmasi serah terima salinan"')];
    expect(has(html({}))).toEqual([true, false, false]);
    expect(has(html({ task }))).toEqual([false, true, false]);
    expect(has(html({ task: { ...task, approved_at: day(3).toISOString(), copy_request_id: COPY } }))).toEqual([false, false, true]);
    const checked = { ...task, approved_at: day(3).toISOString(), copy_request_id: COPY };
    expect([false, true].map((again) => html({ task: { ...checked, again } }).includes("Ada isi rekam medis baru setelah salinan ini diperiksa"))).toEqual([false, true]);
    expect(has(html({ old_copies: [COPY] }))[2]).toBe(true);
  });
  it("linked evidence of this patient opens the closing; other evidence can still be linked", async () => {
    const html = await page(true);
    expect(html).toMatch(/data-step="next"[^>]*>(?:<[^>]+>)*Tutup permintaan/);
    expect(html).toContain("Tautkan bukti lain");
  });
  it("evidence that is no longer this patient's opens no step: linking more would lead nowhere", async () => {
    const html = await page(false);
    expect(html).toContain("dibatalkan pemohon sampai data pasiennya diperiksa lagi");
    expect(html).not.toContain('data-step="next"');
    expect(html).not.toContain("Tautkan Bukti");
    expect(html).not.toContain("Konfirmasi Serah Terima Salinan");
    expect(html).toContain("Tutup permintaan");
  });
});

describe("what the browser loads", () => {
  // Follows value imports from the client files; a "use server" file is a reference in the browser, not code.
  const at = (from: string, spec: string) => {
    const p = resolve(dirname(from), spec);
    return [p, `${p}.ts`, `${p}.tsx`, join(p, "index.ts"), join(p, "index.tsx")].find((x) => /\.tsx?$/.test(x) && existsSync(x));
  };
  const reach = (start: string) => {
    const seen = new Set<string>();
    const packages = new Set<string>();
    const walk = (f: string) => {
      if (seen.has(f)) return;
      seen.add(f);
      const src = readFileSync(f, "utf8");
      if (/^\s*(\/\/.*\n\s*)*["']use server["']/.test(src)) return;
      for (const m of src.matchAll(/^(?:import|export)\s+(type\s)?([^;"']*?from\s*)?["']([^"']+)["']/gm)) {
        const only = m[2]?.match(/^\{([^}]*)\}\s*from/)?.[1].split(",").map((x) => x.trim()).filter(Boolean);
        if (m[1] || (only && only.length > 0 && only.every((x) => x.startsWith("type ")))) continue;
        if (!m[3].startsWith(".")) { packages.add(m[3]); continue; }
        const next = at(f, m[3]);
        if (next) walk(next);
      }
    };
    walk(resolve(start));
    return { seen, packages };
  };
  it.each(["permintaan/forms.tsx", "permintaan/patient-field.tsx", "forms.tsx"])("%s reaches no node:crypto", (f) => {
    const { seen, packages } = reach(`src/app/(app)/privasi/${f}`);
    expect(seen.size).toBeGreaterThan(5);
    expect([...packages].filter((p) => p.startsWith("node:") || p === "pg" || p === "server-only")).toEqual([]);
  });
  it("the walk does find it behind the module's index", () => {
    expect([...reach("src/modules/privacy/requests/index.ts").packages]).toContain("node:crypto");
  });
});
