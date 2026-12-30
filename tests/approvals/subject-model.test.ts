// PLAN rank 12 Done-when: every approval type opens its record and no internal code is visible (FLOW-01, UX-26). The words come from
// persetujuan/subject-model.ts; approval_subject itself is exercised with real records in the module tests (tests/support/approval-subject).
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { subjectTitle, type SubjectView, subjectView } from "../../src/app/(app)/persetujuan/subject-model";
import type { Role } from "../../src/auth/policy";
import { APPROVAL_TYPES, type ApprovalSubject } from "../../src/modules/approvals/inbox";
import { SETTINGS } from "../../src/modules/settings/registry";
import { noInternal } from "../support/approval-subject";

const ID = "00000000-0000-7000-8000-000000000001";
const at = "2026-12-01T03:00:00+00:00";
const L = (name: string, quantity: number, unit_price: number, item_id = name) => ({ item_id, name, unit: "btl", quantity, unit_price });
// One subject per kind; `type` names the approval type it belongs to.
const S: { type: string; roles: Role[]; amount?: number; s: ApprovalSubject }[] = [
  { type: "purchase_order", roles: ["owner"], amount: 12_000_000, s: { kind: "purchase_order_request", po_id: ID, number: "PO-202612-0001", supplier: "PT Farma", expected_date: "2026-12-30", note: null, po_state: "draft",
    amount: 12_000_000, owner_from: 10_000_000, request_state: "pending", lines: [L("Serum", 10, 1_200_000)], previous: { state: "rejected", amount: 11_000_000, expected_date: null, note: null, lines: [L("Serum", 9, 1_200_000)] } } },
  { type: "goods_receipt", roles: ["owner"], amount: 12_000_000, s: { kind: "goods_receipt_review", receipt_id: ID, supplier: "PT Farma", amount: 12_000_000, owner_from: 10_000_000, request_state: "pending", received_at: at,
    delivery_note: "SJ-1", reversed: false, week_total: 18_000_000, week_entries: 2, lines: [{ name: "Serum", unit: "btl", batch_no: "B-1", expiry: "2027-01-01", quantity: 10, unit_price: 1_200_000 }] } },
  { type: "stock_adjustment", roles: ["owner", "manager"], s: { kind: "stock_count", count_id: ID, started_at: at, threshold_pct: 2, total: 3, blind: false, hidden: false, counter: false,
    lines: [{ name: "Serum", unit: "btl", batch_no: "B-1", expiry: "2027-01-01", depot: "Gudang", system_qty: 10, counted_qty: 7.5, uncosted: false, value: -250_000 },
      { name: "Kasa", unit: "lembar", batch_no: "B-2", expiry: null, depot: null, system_qty: 1, counted_qty: 2, uncosted: true, value: null }] } },
  { type: "disposal", roles: ["owner", "manager"], amount: 500, s: { kind: "stock_disposal", item_id: ID, name: "Serum", unit: "btl", batch_no: "B-1", expiry: "2026-01-01", quantity: 2, batch_qty: 5, cause: "temperature_excursion",
    vial: false, owner_level: false, uncosted: true, witness: "Sari", depot: "Gudang" } },
  { type: "transfer_loss", roles: ["owner", "manager"], amount: 1_500_000, s: { kind: "transfer_decision", transfer_id: ID, from_branch: "Cabang Satu", to_branch: "Cabang Dua", name: "Serum", unit: "btl", batch_no: "B-1", expiry: "2027-01-01",
    difference: "missing", sent: 6, short: 3, lost: 2, found_from: 1, found_to: 0, owner_level: false, special: true, uncosted: true, request_state: "pending_approval" } },
  { type: "invoice_void", roles: ["owner", "manager"], amount: 200_000, s: { kind: "invoice", invoice_id: ID, number: "INV-1", issued_at: at, items: 2, total: 200_000, paid: 0 } },
  { type: "manual_discount", roles: ["owner", "manager"], amount: 50_000, s: { kind: "invoice_line", invoice_id: ID, number: "INV-1", item: "Facial", quantity: 2, gross: 400_000 } },
  { type: "refund_exception", roles: ["owner", "manager"], amount: 100_000, s: { kind: "refund", refund_id: ID, number: "INV-1", item: "Facial", line_total: 200_000, held: 150_000, type: "goodwill", cause: "patient", destination: "cash", money: 100_000, cash: 40_000, given: 20_000 } },
  { type: "write_off", roles: ["owner"], amount: 75_000, s: { kind: "receivable", receivable_id: ID, amount: 100_000, collected: 25_000, created_at: at } },
  { type: "cash_shift_variance", roles: ["owner", "manager"], amount: 15_000, s: { kind: "cash_shift_count", shift_id: ID, opened_at: at, counted: 85_000, expected: 100_000, first: null, threshold: 50_000, cashier: null } },
  { type: "commission_batch", roles: ["owner"], amount: 900, s: { kind: "payout_batch", batch_id: ID, period: "2026-11", recipients: 3, gross: 1_000, adjustments: -100, net: 900, previous: { period: "2026-10", net: 800 } } },
  { type: "pay_sheet", roles: ["owner"], amount: 1_250_000, s: { kind: "pay_sheet", period: "2026-11", first_day: "2026-11-01", last_day: "2026-11-30", request_state: "pending_approval", people: 3, seat: 600_000, correction: -150_000, bonus: 200_000, deduction: 25_000, tax: 0, commission: 625_000, amount: 1_250_000, previous: { period: "2026-10", amount: 1_100_000 } } },
  { type: "attribution_correction", roles: ["owner", "manager"], s: { kind: "commission_sale_attribution", invoice_id: ID, number: "INV-1", closing: "Rina", guiding: null, closing_before: "Budi", guiding_before: null } },
  { type: "attribution_correction", roles: ["owner", "manager"], s: { kind: "commission_performer_correction", patient_id: ID, invoice_id: ID, treatment: "Facial", finished_at: "2026-12-01T03:00:00Z", number: "INV-1", before: "Budi", after: "Rina" } },
  { type: "attribution_correction", roles: ["owner", "manager"], s: { kind: "guiding_bc_assignment", patient_id: ID, guiding: "Rina", guiding_before: null } },
  { type: "setting_change_owner", roles: ["owner"], s: { kind: "setting_version", key: "SET-43", branch_id: null, value: { ...(SETTINGS.find((x) => x.key === "SET-43") as { default: object }).default, po_owner: 5_000_000 },
    before: (SETTINGS.find((x) => x.key === "SET-43") as { default: object }).default } },
  // every setting someone may draft, in the settings' own words
  ...SETTINGS.filter((x) => x.kind === "value" && !x.hidden && x.drafts.some((d) => d.approver === "facility_head")).map((x) => ({ type: "setting_change_fh", roles: ["facility_head", "owner"] as Role[],
    s: { kind: "setting_version" as const, key: x.key, branch_id: null, value: x.kind === "value" ? x.default : null, before: null } })),
  ...SETTINGS.filter((x) => x.kind === "value" && !x.hidden && x.drafts.some((d) => d.approver === "owner")).map((x) => ({ type: "setting_change_owner", roles: ["owner"] as Role[],
    s: { kind: "setting_version" as const, key: x.key, branch_id: null, value: x.kind === "value" ? x.default : null, before: null } })),
  { type: "record_late_correction", roles: ["records_officer", "facility_head"], s: { kind: "letter_correction", letter_id: ID } },
  { type: "merge_shortage", roles: ["owner"], amount: 150_000, s: { kind: "patient_merge_shortage", patient_id: ID, patient: "Sari", mrn: "RM-2", used_by: "Rani", used_by_mrn: "RM-1", amount: 150_000, moved: 250_000, undone_at: "2026-12-20T03:00:00Z" } },
  { type: "supplier_write_off", roles: ["owner"], amount: 100_000, s: { kind: "supplier_write_off_request", return_id: ID, supplier: "PT Farma", amount: 100_000, returned_at: at, name: "Serum", unit: "btl", quantity: 10, uncosted: true, request_state: "pending", credited: false } },
  { type: "payment_method_correction", roles: ["owner", "manager"], amount: 300_000, s: { kind: "payment_method_correction", receipt_id: ID, number: "KW-1", shift_id: ID, received_at: at, amount: 300_000, from: "qris_manual", to: "cash", reference: null, cashier: "Dewi", request_state: "pending" } },
  { type: "payment_cancel", roles: ["owner", "manager"], amount: 300_000, s: { kind: "payment_cancellation", receipt_id: ID, number: "KW-1", bill: "INV-1", received_at: at, amount: 300_000, tenders: [{ method: "cash", amount: 100_000 }, { method: "edc", amount: 200_000 }], cashier: "Dewi", request_state: "pending" } },
  { type: "petty_cash_variance", roles: ["owner", "manager"], amount: 30_000, s: { kind: "petty_cash_count", branch_id: ID, branch: "Kemang", counted: 650_000, book: 680_000, counted_at: at, threshold: 50_000, counter: "Dewi" } },
  { type: "handover_settlement", roles: ["owner"], amount: 50_000, s: { kind: "handover_settlement", name: "Serum", quantity: 0.5, handed_at: at, cost: 50_000, request_state: "pending" } },
];

describe("rank 12: every approval type shows its record in the clinic's own words", () => {
  it("covers every type; the catalog reviews keep their own section with its link (review_target)", () => {
    expect([...new Set([...S.map((x) => x.type), "catalog_clinical_review", "catalog_materials_review"])].sort()).toEqual(Object.keys(APPROVAL_TYPES).sort());
    for (const x of S) expect([...APPROVAL_TYPES[x.type].approverRoles].sort(), x.type).toEqual([...x.roles].sort());
  });
  it("each approver gets a link to the record, and no code, id or setting key in the words, in every state", () => {
    for (const { s, roles, amount, type } of S) for (const role of roles) for (const state of ["pending", "approved", "rejected", "cancelled"] as const) {
      const v = subjectView(s, { role, state, amount: amount ?? null, branchId: ID }) as SubjectView;
      noInternal(v);
      expect(v.link?.href, `${type} ${role}`).toMatch(/^\/[a-z]/);
      expect(v.impact.length, type).toBeGreaterThan(0);
      if (state === "pending" && s.kind !== "letter_correction") expect(v.changes.length + v.lines.length, `${type}: old and new`).toBeGreaterThan(0); // the letter's own text is clinical
    }
  });
  it("old and new value", () => {
    const show = (k: ApprovalSubject["kind"]) => { const x = S.find((y) => y.s.kind === k)!; return subjectView(x.s, { role: "owner", state: "pending", amount: x.amount ?? null, branchId: ID }) as SubjectView; };
    expect(show("purchase_order_request").changes[0]).toEqual({ label: "Total PO (ditolak sebelumnya)", before: "Rp11.000.000", after: "Rp12.000.000" });
    expect(show("purchase_order_request").changes[1]).toEqual({ label: "Perkiraan tiba", before: "Belum diisi", after: "30 Des 2026" });
    expect(show("refund").changes).toEqual([{ label: "Uang pasien di item ini", before: "Rp150.000", after: "Rp50.000" }]);
    const refund = S.find((y) => y.s.kind === "refund")!.s as Extract<ApprovalSubject, { kind: "refund" }>;
    const view = (x: Partial<typeof refund>) => subjectView({ ...refund, ...x }, { role: "owner", state: "pending", amount: 100_000, branchId: ID }) as SubjectView;
    expect(view({ type: "undelivered", in_doubt: true }).impact[0]).toBe("Pasien pernah mendapat tindakan ini di kunjungan lain, dan tagihannya tidak tercatat. Pastikan item ini memang belum dikerjakan.");
    expect(view({ type: "undelivered" }).impact.join(" ")).not.toContain("kunjungan lain");
    // 0633: a unit given and one not given in one refund: both parts, and only when both exist
    const both = view({ unused: 60_000 });
    expect(both.facts.filter((f) => f.label.startsWith("Untuk yang"))).toEqual([{ label: "Untuk yang belum diberikan", value: "Rp60.000" }, { label: "Untuk yang sudah diberikan", value: "Rp40.000" }]);
    expect(both.impact.at(-1)).toBe("Hanya bagian yang sudah diberikan, Rp40.000, mengurangi pendapatan klinik.");
    for (const unused of [null, 0, 100_000]) expect(view({ unused }).facts.some((f) => f.label.startsWith("Untuk yang"))).toBe(false);
    expect(view({ money: 70_000, cash: 70_000, fee: 30_000 }).impact.slice(0, 2)).toEqual([expect.stringContaining("Rp70.000 boleh dikembalikan"), "Rp30.000 dari Rp100.000 dipakai untuk biaya konsultasi."]);
    expect(view({}).impact).toEqual(["Bila disetujui, Rp100.000 boleh dikembalikan ke pasien. Uang keluar saat pembayarannya dicatat.", "Dibayar Rp40.000 tunai dan Rp60.000 lewat transfer."]);
    expect(view({}).facts.slice(3)).toEqual([{ label: "Jenis", value: "Potongan setelah layanan" }, { label: "Penyebab", value: "Pasien" }, { label: "Potongan sebelumnya di item ini", value: "Rp20.000" }]);
    const out = view({ type: "balance", number: null, item: null, line_total: null, given: null, held: 300_000, cash: 0 }); // a payout has no bill
    expect(out.changes).toEqual([{ label: "Saldo pasien", before: "Rp300.000", after: "Rp200.000" }]);
    expect(out.facts.map((f) => f.label)).toEqual(["Jenis", "Penyebab"]);
    expect(view({ destination: "balance", money: null, cash: null }).impact).toEqual(["Bila disetujui, Rp100.000 langsung masuk saldo pasien."]);
    const count = show("stock_count");
    expect(count.lines[0]).toEqual({ title: "Serum", detail: "Batch B-1 · kedaluwarsa 1 Jan 2027 · Gudang", before: "10 btl", after: "7,5 btl", heads: ["Jumlah di sistem", "Hasil hitung"], note: "Selisih −2,5 btl, sekitar −Rp250.000" });
    expect(count.lines[1].note).toBe("Selisih +1 lembar, harga modal belum ada");
    expect(count.facts.at(-1)?.value).toBe("3 batch, 2 berselisih, 1 cocok");
    expect([count.amount, count.impact[1]]).toEqual(["Perkiraan selisih −Rp250.000", "Perkiraan memakai harga modal terakhir; item tanpa harga modal belum terhitung."]);
    expect(show("stock_disposal").changes).toEqual([{ label: "Sisa stok batch ini", before: "5 btl", after: "3 btl" }]);
    expect(show("invoice_line").changes[0]).toMatchObject({ before: "Rp400.000", after: "Rp350.000" });
    expect(show("receivable").changes[0]).toMatchObject({ before: "Rp75.000", after: "Rp0" });
    expect(show("cash_shift_count").changes).toEqual([{ label: "Uang di laci", before: "Rp100.000", after: "Rp85.000", heads: ["Seharusnya", "Hasil hitung"] }]); // two amounts of one moment, not an old and a new one
    expect(show("cash_shift_count").impact[0]).toContain("Selisih −Rp15.000 (uang kurang)");
    // 0197: the blind first count differed, the recount equals the system amount
    const same = subjectView({ kind: "cash_shift_count", shift_id: ID, opened_at: at, counted: 100_000, expected: 100_000, first: 80_000, threshold: 50_000, cashier: null }, { role: "owner", state: "pending", amount: 0, branchId: ID });
    expect(same?.facts.at(-1)).toEqual({ label: "Hitungan pertama", value: "Rp80.000" });
    expect(same?.impact[0]).toMatch(/^Hitungan pertama berbeda, hitungan ulang sama dengan sistem\./);
    expect(show("setting_version").changes).toEqual([{ label: "Pembelian perlu disetujui Owner mulai", before: "Rp10.000.000", after: "Rp5.000.000" }]); // only what changes
  });
  it("a row of the list says what is asked, without a code or an id", () => {
    const titles = Object.fromEntries(S.filter((x) => x.s.kind !== "setting_version").map((x) => [x.s.kind, subjectTitle(x.s)]));
    expect(titles).toEqual({
      purchase_order_request: "PO-202612-0001 ke PT Farma", goods_receipt_review: "dari PT Farma", stock_count: "Serum dan 1 batch lain", stock_disposal: "Serum, 2 btl", transfer_decision: "Serum, 2 btl", invoice: "tagihan INV-1", invoice_line: "Facial, tagihan INV-1",
      refund: "Facial, tagihan INV-1", receivable: "sejak 1 Des 2026", cash_shift_count: "shift, 1 Des 2026", payout_batch: "November 2026", pay_sheet: "November 2026", commission_sale_attribution: "tagihan INV-1",
      guiding_bc_assignment: "BC Pembimbing menjadi Rina", commission_performer_correction: "pelaksana Facial", letter_correction: "surat dokter", patient_merge_shortage: "Sari", supplier_write_off_request: "retur ke PT Farma", handover_settlement: "Serum, 0,5 unit", payment_method_correction: "struk KW-1", payment_cancellation: "struk KW-1", petty_cash_count: "Kemang, 1 Des 2026",
    });
    expect(subjectTitle({ kind: "setting_version", key: "SET-999", branch_id: null, value: 1, before: null })).toBeNull();
    for (const x of S) expect(subjectTitle(x.s) ?? "", x.type).not.toMatch(/\b[a-z]+_[a-z_]+\b|SET-\d|[0-9a-f]{8}-/);
  });
  it("a blind count shows its requester no quantity, no difference and no batch that differs", () => {
    const s: ApprovalSubject = { kind: "stock_count", count_id: ID, started_at: at, threshold_pct: 2, total: 3, blind: true, hidden: true, counter: false, lines: [] };
    const v = subjectView(s, { role: "pharmacist", state: "pending", amount: null, branchId: ID }) as SubjectView;
    noInternal(v);
    expect([v.lines, v.changes, v.amount, v.facts.map((f) => f.label)]).toEqual([[], [], null, ["Dihitung mulai", "Batch dihitung"]]);
    expect(subjectTitle(s)).toBe("3 batch dihitung");
  });
  it("a batch with nobody to pay still shows its zeros and the month before; once rejected its figures are gone (0102) and none are shown", () => {
    const s: ApprovalSubject = { kind: "payout_batch", batch_id: ID, period: "2026-11", recipients: 0, gross: 0, adjustments: 0, net: 0, previous: { period: "2026-10", net: 800_000 } };
    const view = (state: "pending" | "rejected") => subjectView(s, { role: "owner", state, amount: null, branchId: null });
    expect(view("pending")?.facts.map((f) => f.value)).toEqual(["November 2026", "0 staf", "Rp0", "Rp0", "Rp0"]);
    expect(view("pending")?.changes).toEqual([{ label: "Dibanding Oktober 2026", before: "Rp800.000", after: "Rp0" }]);
    expect([view("rejected")?.facts.length, view("rejected")?.changes]).toEqual([1, []]);
    // 0285: the pay date is part of what is approved
    const dated = subjectView({ ...s, pay_on: "2026-12-31" }, { role: "owner", state: "pending", amount: null, branchId: null });
    expect(dated?.facts.at(-1)).toEqual({ label: "Tanggal bayar", value: "31 Des 2026" });
  });
  it("a setting without an older value, or an older value without the field, is compared with the default", () => {
    const def = SETTINGS.find((x) => x.key === "SET-43") as { default: Record<string, unknown> };
    const older = Object.fromEntries(Object.entries(def.default).filter(([k]) => k !== "po_owner"));
    for (const before of [null, older]) expect(subjectView({ kind: "setting_version", key: "SET-43", branch_id: null, value: { ...def.default, po_owner: 5_000_000 }, before }, { role: "owner", state: "pending", amount: null, branchId: null })?.changes)
      .toEqual([{ label: "Pembelian perlu disetujui Owner mulai", before: "Rp10.000.000", after: "Rp5.000.000" }]);
  });
  it("a setting this version does not know shows neither its key nor its raw value: the page says it cannot be shown", () => {
    const v = subjectView({ kind: "setting_version", key: "SET-999", branch_id: null, value: { x_y: 1 }, before: null }, { role: "owner", state: "pending", amount: null, branchId: null });
    expect(v).toBeNull();
  });
  it("every subject link for every approver resolves to a real page.tsx under src/app/(app); finance gets no link for supplier_write_off_request", () => {
    const appDir = join(import.meta.dirname, "../../src/app/(app)");
    const exists = (href: string) => {
      const parts = href.split("?")[0].split("/").filter(Boolean);
      const walk = (dir: string, i: number): boolean => {
        if (i === parts.length && existsSync(join(dir, "page.tsx"))) return true;
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          if (!e.isDirectory()) continue;
          if (e.name.startsWith("(") && e.name.endsWith(")")) {
            if (walk(join(dir, e.name), i)) return true;
          } else if (i < parts.length && (e.name === parts[i] || (e.name.startsWith("[") && e.name.endsWith("]")))) {
            if (walk(join(dir, e.name), i + 1)) return true;
          }
        }
        return false;
      };
      return walk(appDir, 0);
    };
    const broken: string[] = [];
    for (const { s, roles, amount, type } of S) {
      for (const role of roles) {
        const v = subjectView(s, { role, state: "pending", amount: amount ?? null, branchId: ID }) as SubjectView;
        if (v.link && !exists(v.link.href)) broken.push(`${type} (${role}): ${v.link.href}`);
      }
    }
    expect(broken).toEqual([]);
    const wo = S.find((x) => x.s.kind === "supplier_write_off_request")!;
    expect(subjectView(wo.s, { role: "owner", state: "pending", amount: wo.amount ?? null, branchId: ID })?.link).toEqual({ href: `/pembelian/retur/${ID}/cetak`, label: "Buka Surat Retur" });
    expect(subjectView(wo.s, { role: "finance", state: "pending", amount: wo.amount ?? null, branchId: ID })?.link).toBeNull();
  });
});
