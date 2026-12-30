// Log Audit words (UX-31): a row names what changed, no code is ever text, and "Buka" stands only where the reader's role opens the page.
import { describe, expect, it } from "vitest";
import { actorRole, OBJECT_LABEL, objectHref, objectLabel, rowObject, rowTitle } from "../../src/app/(app)/audit/labels";

const ID = "00000000-0000-7000-8000-000000000001";
const row = (x: Partial<{ action: string; reasonCode: string | null; objectKind: string; actingRole: string | null }> = {}) => ({ action: "settings_change", reasonCode: null, objectKind: "lead", actingRole: "bc", ...x });

describe("Log Audit words", () => {
  it("a change without words of its own names its object", () => {
    expect(rowTitle(row({ reasonCode: "lead_contacted" }))).toBe("Lead diubah");
    expect(rowTitle(row({ objectKind: "setting_version" }))).toBe("Pengaturan diubah");
    expect(rowTitle(row({ reasonCode: "invoice_issued", objectKind: "invoice" }))).toBe("Tagihan diterbitkan");
    expect(rowTitle(row({ action: "break_glass", reasonCode: "record_viewed" }))).toBe("Akses darurat ke rekam medis");
    expect(["package_sale_stopped", "package_sale_resumed"].map((r) => rowTitle(row({ objectKind: "catalog_item", reasonCode: r })))).toEqual(["Penjualan paket dihentikan", "Paket dijual lagi"]); // 0664
  });
  it("what the vendor's team did reads as their action, in the clinic's words", () => {
    const v = row({ action: "approval", objectKind: "billing_read", actingRole: "vendor:platform_owner" });
    expect([rowTitle(v), rowObject(v), actorRole(v.actingRole)]).toEqual(["Tagihan server dibaca", "Layanan KlinikMu", "Tim KlinikMu (pemilik platform)"]);
    expect([rowTitle({ ...v, objectKind: "new_vendor_action" }), actorRole("vendor:none"), actorRole(null)]).toEqual(["Tindakan tim KlinikMu", "Tim KlinikMu", null]);
    // the vendor's service writes without a role (0119); a clinic approval without a role stays an approval
    const s = row({ action: "approval", objectKind: "vendor_invoice_settled", actingRole: null });
    expect([rowTitle(s), rowObject(s)]).toEqual(["Tagihan server lunas", "Layanan KlinikMu"]);
    expect([rowTitle({ ...s, objectKind: "approval" }), rowObject({ ...s, objectKind: "approval" })]).toEqual(["Persetujuan", "Persetujuan"]);
  });
  it("staff, licences, leave, rosters and branches are named, not \"Data lain\"", () => {
    for (const k of ["staff", "staff_credential", "staff_leave", "branch_roster", "branch", "room", "branch_device", "queue_ticket", "control_visit_request", "treatment_note", "stock_sample",
      "invoice_line", "deposit_legal_approval", "pharmacy_rule_start"]) expect(objectLabel(k), k).not.toBe("Data lain");
    expect(rowTitle(row({ objectKind: "staff_credential", reasonCode: "credential_recorded" }))).toBe("Izin staf dicatat");
    expect(rowTitle(row({ action: "approval", objectKind: "staff_credential", reasonCode: "credential_rejected" }))).toBe("Izin staf ditolak");
    expect(rowTitle(row({ objectKind: "branch", reasonCode: "branch_hours" }))).toBe("Cabang diubah");
  });
  it("an unknown code is never shown", () => {
    for (const x of [row({ objectKind: "new_kind", reasonCode: "new_reason" }), row({ action: "new_action", objectKind: "new_kind", actingRole: "new_role" })])
      expect([rowTitle(x), objectLabel(x.objectKind), rowObject(x), actorRole(x.actingRole)].join(" ")).not.toMatch(/_|undefined/);
    expect(Object.values(OBJECT_LABEL).filter((l) => /_/.test(l))).toEqual([]);
  });
  it("Buka only for a role the page opens for", () => {
    const opens = (kind: string) => ["owner", "facility_head", "records_officer"].filter((r) => objectHref(kind, ID, r));
    expect(objectHref("invoice", ID, "owner")).toBe(`/kasir/${ID}`);
    expect(Object.fromEntries(["approval", "patient", "complaint_task", "clinical_request", "clinical_incident", "medical_letter", "invoice", "refund", "data_subject_request", "visit"].map((k) => [k, opens(k)]))).toEqual({
      approval: ["owner", "facility_head", "records_officer"], patient: ["owner", "facility_head", "records_officer"], complaint_task: ["facility_head"],
      clinical_request: ["facility_head", "records_officer"], clinical_incident: ["owner", "facility_head"], medical_letter: ["facility_head", "records_officer"],
      invoice: ["owner"], refund: ["owner"], data_subject_request: ["owner"], visit: [],
    });
    expect(objectHref("invoice", null, "owner")).toBeNull(); // the auditor's masked rows carry no id
    expect(objectHref("constructor", ID, "owner")).toBeNull();
  });
});
