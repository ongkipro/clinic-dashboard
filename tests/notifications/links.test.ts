// Rank 13 (UX4C-27): no notification opens a refused page. Walks every type of the database registry and every role that can receive it
// (personal types: every role, since the person may work in any of them), and checks the link against the page's own gate. A type that
// has no page for a role must be listed here by name, so a new type is a decision, never an accident.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ROLES } from "../../src/auth/policy";
import { createHarness, type Harness } from "../rls/harness";

vi.mock("server-only", () => ({}));
const ID = "00000000-0000-4000-8000-000000000099";
// Roles that work clinic-wide: no active branch unless they pick one. Every other role binds one (approval_actor, 0048).
const WIDE = new Set(["owner", "admin_pusat", "finance", "central_cs", "marketing", "purchasing", "auditor"]);
// Pages that open for another branch than the active one: the person's own, the clinic's (an item of the master list), or readable at every allowed branch.
const ANY_BRANCH = /^\/(saya\/|persetujuan\/|layanan\/|staf(\?|$)|pesan\/nomor$|stok\/item\/|kepatuhan\/dokumen$|jadwal-staf\?cabang=|pasien\/|kasir\/paket-saldo\/koreksi-sesi\/|privasi[/?]|situs\/alamat$|situs\/promo#|pembelian\/utang\/rekening$|otomasi#usulan$|situs\/perawatan\/)/;
const APP = join(import.meta.dirname, "../../src/app/(app)");
// Types a person receives by name (recipient_staff_id), whatever role they then work in.
const PERSONAL = new Set(["credential_expiry", "request_approved", "request_declined", "commission_paid", "commission_answered", "attendance_corrected", "pay_paid"]);
// Role types that open nothing: the page does not exist, or it refuses the role.
const NO_PAGE: Record<string, string> = {
  test_alert: "fixture type", test_staff_alert: "fixture type",
  tenant_lifecycle: "a fact about the clinic; no page shows it",
  clinic_renamed: "a fact about the clinic; its name stands on every page and paper",
  patient_search_abuse: "the count is kept in patient_search_log, which no page shows",
  instalment_due: "the notice carries the schedule, the page needs the patient",
};

let h: Harness;
let types: { key: string; recipient_roles: string[]; subject_kinds: string[] }[];
let link: typeof import("../../src/app/(app)/saya/notifikasi/links").subjectLink;
// Page -> the gate the page itself uses; "all" for a page every signed-in role may open.
let gates: [RegExp, Iterable<string> | "all"][];
beforeAll(async () => {
  h = await createHarness();
  types = (await h.admin.query(`select key, recipient_roles, subject_kinds from notification_types order by key`)).rows;
  link = (await import("../../src/app/(app)/saya/notifikasi/links")).subjectLink;
  gates = [
    [/^\/saya\/permintaan\//, "all"],
    [/^\/saya\/komisi\/slip\//, "all"],
    [/^\/saya\/kehadiran$/, "all"],
    [/^\/saya\/komisi#pertanyaan$/, "all"],
    [/^\/komisi\/pertanyaan$/, (await import("../../src/app/(app)/komisi/data")).QUESTION_READERS],
    [/^\/saya\/bayaran\//, "all"],
    [/^\/saya\/tagihan-server$/, (await import("../../src/app/(app)/saya/tagihan-server/data")).PAGE_ROLES],
    [/^\/persetujuan\//, (await import("../../src/modules/approvals/inbox")).INBOX_READERS],
    [/^\/permintaan\/koreksi-sesi\//, (await import("../../src/app/(app)/kasir/paket-saldo/koreksi-sesi/data")).ROOM],
    [/^\/kasir\/paket-saldo\/koreksi-sesi\//, (await import("../../src/app/(app)/kasir/paket-saldo/koreksi-sesi/data")).CASHIER],
    [/^\/kasir\/paket-saldo\/akan-berakhir$/, (await import("../../src/app/(app)/kasir/paket-saldo/data")).EXTENDERS],
    [/^\/permintaan\//, (await import("../../src/app/(app)/permintaan/labels")).READERS],
    [/^\/keluhan\/insiden\//, (await import("../../src/app/(app)/keluhan/insiden/labels")).READERS],
    [/^\/keluhan\/telepon\//, (await import("../../src/app/(app)/keluhan/telepon/labels")).CALLERS],
    [/^\/keluhan\?hubungi=1$/, (await import("../../src/app/(app)/keluhan/labels")).READERS],
    [/^\/keluhan\//, (await import("../../src/app/(app)/keluhan/labels")).READERS],
    [/^\/layanan\//, (await import("../../src/app/(app)/layanan/data")).READERS],
    [/^\/kasir$/, (await import("../../src/app/(app)/kasir/labels")).READERS],
    [/^\/kasir\/[^/]+$/, (await import("../../src/app/(app)/kasir/labels")).READERS], // one bill
    [/^\/pemeriksaan\//, (await import("../../src/app/(app)/pemeriksaan/data")).READERS],
    [/^\/staf\?segmen=undangan$/, (await import("../../src/modules/org/staff/page-data")).INVITATION_READERS], // others read no invitation
    [/^\/staf\/kompetensi$/, (await import("../../src/app/(app)/staf/kompetensi/labels")).READERS],
    [/^\/pelimpahan$/, (await import("../../src/app/(app)/pelimpahan/labels")).READERS],
    [/^\/ruang\//, (await import("../../src/app/(app)/ruang/labels")).READERS],
    [/^\/staf\/[^/]+\/pekerjaan(\?|$)/, (await import("../../src/modules/org/staff/page-data")).LEFT_WORK_READERS],
    [/^\/staf(\?|$)/, (await import("../../src/modules/org/staff/page-data")).STAFF_READERS],
    [/^\/kepatuhan\/dokumen$/, (await import("../../src/app/(app)/kepatuhan/dokumen/data")).PAPER_READERS],
    [/^\/jadwal-staf(\?|$)/, (await import("../../src/app/(app)/jadwal-staf/data")).WRITERS],
    [/^\/logbook\/alat\//, (await import("../../src/app/(app)/logbook/labels")).READERS],
    [/^\/logbook(\?|$)/, (await import("../../src/app/(app)/logbook/labels")).READERS],
    [/^\/pesan\/nomor$/, (await import("../../src/app/(app)/pesan/data")).NUMBER_READERS],
    [/^\/stok\/permintaan#/, (await import("../../src/app/(app)/stok/labels")).READERS],
    [/^\/apotek\/siapkan#isi-ruang$/, ["pharmacist"]], // the part of the page a room asks from; loadRoomTasks
    [/^\/situs\/promo#usulan$/, (await import("../../src/app/(app)/situs/promo/data")).PROMO_READERS],
    [/^\/pembelian\/utang\/rekening$/, (await import("../../src/app/(app)/pembelian/labels")).FOR.account],
    [/^\/stok\/(peringatan|item)/, (await import("../../src/app/(app)/stok/labels")).READERS],
    [/^\/pembelian\/transfer\//, (await import("../../src/app/(app)/pembelian/labels")).READERS],
    [/^\/jadwal\/tunggu/, (await import("../../src/app/(app)/jadwal/daftar/data")).WAITLIST_READERS],
    [/^\/cek-online(\?|$)/, (await import("../../src/app/(app)/cek-online/labels")).READERS],
    [/^\/jadwal\/permintaan-pasien$/, (await import("../../src/app/(app)/jadwal/permintaan-pasien/labels")).READERS],
    [/^\/jadwal\/kontrol/, (await import("../../src/app/(app)/jadwal/kontrol/labels")).READERS],
    [/^\/privasi\?bagian=kebocoran$/, (await import("../../src/app/(app)/privasi/calon-pasien/labels")).OFFICERS],
    [/^\/privasi\/(calon-pasien|permintaan)\//, (await import("../../src/app/(app)/privasi/calon-pasien/labels")).OFFICERS],
    [/^\/salinan-rekam-medis$/, (await import("../../src/app/(app)/salinan-rekam-medis/labels")).READERS],
    [/^\/situs\/alamat$/, ["owner", "admin_pusat", "marketing"]],
    [/^\/otomasi#usulan$/, ["owner", "admin_pusat"]],
    [/^\/situs\/perawatan\//, (await import("../../src/app/(app)/situs/data")).READERS],
    [/^\/lead\/[^/]+$/, (await import("../../src/app/(app)/lead/roles")).LEAD_READERS],
    [/^\/jadwal\/terdampak(\?|$)/, (await import("../../src/app/(app)/jadwal/data")).WRITERS],
    [/^\/pasien\//, (await import("../../src/app/(app)/pasien/_components/data")).READERS],
  ];
});
afterAll(async () => { await h?.close(); });

describe("every notification type of the registry", () => {
  it("opens an existing page that admits the recipient, or nothing for a stated reason", () => {
    const bad: string[] = [];
    const opened = new Set<string>();
    for (const t of types) for (const kind of t.subject_kinds) for (const role of PERSONAL.has(t.key) ? ROLES : t.recipient_roles) {
      const n = { type: t.key, subjectKind: kind, subjectId: ID, branchId: "b1" };
      const at = `${t.key} (${kind}) as ${role}`;
      // working at another branch: a page of the active branch only is not opened, and the row says where; so for a clinic-wide role that picked one
      const away = link(n, { role, branchId: "b2" });
      if (away.href && !ANY_BRANCH.test(away.href)) bad.push(`${at}: ${away.href} opened from another branch`);
      const { href } = link(n, { role, branchId: WIDE.has(role) ? null : "b1" });
      if (href && !away.href && !away.elsewhere) bad.push(`${at}: no word about the branch`);
      if (!href) {
        if (!PERSONAL.has(t.key) && !NO_PAGE[t.key] && !NO_PAGE[`${t.key}:${role}`]) bad.push(`${at}: opens nothing, no reason given`);
        continue;
      }
      opened.add(t.key);
      const gate = gates.find(([re]) => re.test(href));
      if (!gate) bad.push(`${at}: ${href} has no known gate`);
      else if (gate[1] !== "all" && ![...gate[1]].includes(role)) bad.push(`${at}: ${href} refuses the role`);
      const dir = href.split(/[?#]/)[0].replace(ID, "[id]");
      const dirs = [dir, dir.replace("[id]", "[visitId]"), dir.replace("[id]", "[taskId]"), dir.replace("[id]", "[sessionId]"), dir.replace("[id]", "[invoiceId]"), dir.replace("[id]", "[batch]"), dir.replace("[id]", "[sheet]"), dir.replace("[id]", "[itemId]")];
      if (!dirs.some((d) => existsSync(join(APP, d, "page.tsx")))) bad.push(`${at}: ${href} is no page`);
    }
    expect(bad).toEqual([]);
    const known = new Set(types.map((t) => t.key));
    expect(Object.keys(NO_PAGE).map((k) => k.split(":")[0]).filter((k) => !known.has(k)), "stale NO_PAGE rows").toEqual([]);
    const real = (k: string) => !k.startsWith("test_"); // a fixture type opens a page for some of its subjects only
    expect([...known].filter((k) => real(k) && !opened.has(k)).sort()).toEqual(Object.keys(NO_PAGE).filter((k) => real(k) && !k.includes(":")).sort());
  });
  it("request_approved and request_declined open the person's own request in every role, whatever its kind", () => {
    for (const type of ["request_approved", "request_declined"]) for (const subjectKind of ["approval", "clinical_request", "role_request", "package_substitution", "leave_request"]) for (const role of ROLES)
      expect(link({ type, subjectKind, subjectId: ID, branchId: "b1" }, { role, branchId: "b2" })).toEqual({ href: `/saya/permintaan/${ID}`, elsewhere: false });
  });
  it("staff_left opens the list of what is left, at the branch the notice is about; the manager reads it at their own branch only", () => {
    const n = { type: "staff_left", subjectKind: "staff", subjectId: ID, branchId: "b1" };
    const page = { href: `/staf/${ID}/pekerjaan?cabang=b1`, elsewhere: false };
    for (const role of ["owner", "admin_pusat"]) expect(link(n, { role, branchId: null })).toEqual(page);
    expect(link(n, { role: "manager", branchId: "b1" })).toEqual(page);
    expect(link(n, { role: "manager", branchId: "b2" })).toEqual({ href: null, elsewhere: true });
    expect(link({ ...n, branchId: null }, { role: "owner", branchId: null }).href).toBe(`/staf/${ID}/pekerjaan`);
    for (const role of ROLES.filter((r) => !["owner", "admin_pusat", "manager"].includes(r))) expect(link(n, { role, branchId: "b1" }), role).toEqual({ href: null, elsewhere: false });
  });
  it("a page of the active branch only is not opened for another branch: the row says where", () => {
    const n = { type: "complaint_klinis", subjectKind: "complaint_task", subjectId: ID, branchId: "b1" };
    expect(link(n, { role: "nurse", branchId: "b1" })).toEqual({ href: `/keluhan/${ID}`, elsewhere: false });
    expect(link(n, { role: "nurse", branchId: "b2" })).toEqual({ href: null, elsewhere: true });
    expect(link(n, { role: "marketing", branchId: "b2" })).toEqual({ href: null, elsewhere: false }); // refused role: no hint either
    expect(link({ ...n, type: "approval_x", subjectKind: "approval" }, { role: "manager", branchId: "b2" }).href).toBe(`/persetujuan/${ID}`); // readable at every allowed branch
    const slot = { type: "waitlist_offer", subjectKind: "waitlist_entry", subjectId: ID, branchId: "b1" }; // waitlist_list refuses another branch than the active one
    for (const role of ["fo_cashier", "manager"]) {
      expect(link(slot, { role, branchId: "b1" }).href).toBe("/jadwal/tunggu?cabang=b1");
      expect(link(slot, { role, branchId: "b2" })).toEqual({ href: null, elsewhere: true });
    }
    expect(link(slot, { role: "central_cs", branchId: null }).href).toBe("/jadwal/tunggu?cabang=b1");
    expect(link({ ...n, subjectId: "../x" }, { role: "nurse", branchId: "b1" }).href).toBeNull();
  });
});
