// Notifikasi drill-down (HYG-NAV-1; rank 13): the page a notification's subject opens, only for a role that page admits and, where the
// page reads the active branch only, only at that branch. The role sets are the pages' own gates, so a gate change moves the link with
// it. Anything else gets no link: the row still reads, and no notification opens a refused page (tests/notifications/links.test.ts
// walks every notification type of the database).
import { INBOX_READERS } from "../../../../modules/approvals/inbox";
import { INVITATION_READERS, LEFT_WORK_READERS, STAFF_READERS } from "../../../../modules/org/staff/page-data";
import { WRITERS as ROSTER } from "../../jadwal-staf/data";
import { WRITERS as BOOKERS } from "../../jadwal/data";
import { WAITLIST_READERS } from "../../jadwal/daftar/data";
import { READERS as KASIR } from "../../kasir/labels";
import { EXTENDERS } from "../../kasir/paket-saldo/data";
import { CASHIER as CORRECTION, ROOM } from "../../kasir/paket-saldo/koreksi-sesi/data";
import { PAPER_READERS } from "../../kepatuhan/dokumen/data";
import { READERS as INCIDENT } from "../../keluhan/insiden/labels";
import { READERS as COMPLAINT } from "../../keluhan/labels";
import { CALLERS } from "../../keluhan/telepon/labels";
import { READERS as SERVICE } from "../../layanan/data";
import { READERS as LOGBOOK } from "../../logbook/labels";
import { READERS as PATIENT } from "../../pasien/_components/data";
import { OFFICERS } from "../../privasi/calon-pasien/labels";
import { READERS as COPY } from "../../salinan-rekam-medis/labels";
import { READERS as SHEET } from "../../pemeriksaan/data";
import { READERS as DELEGATION } from "../../pelimpahan/labels";
import { READERS as CONTROL } from "../../jadwal/kontrol/labels";
import { READERS as ONLINE_CHECK } from "../../cek-online/labels";
import { READERS as PATIENT_ASKED } from "../../jadwal/permintaan-pasien/labels";
import { READERS as REQUEST } from "../../permintaan/labels";
import { NUMBER_READERS } from "../../pesan/data";
import { READERS as ROOM_PAGE } from "../../ruang/labels";
import { LEAD_READERS } from "../../lead/roles";
import { READERS as COMPETENCE } from "../../staf/kompetensi/labels";
import { READERS as PURCHASING } from "../../pembelian/labels";
import { READERS as STOCK } from "../../stok/labels";
import { PAGE_ROLES as VENDOR_BILL } from "../tagihan-server/data";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type Subject = { type: string; subjectKind: string; subjectId: string; branchId: string | null };
export type Viewer = { role: string; branchId?: string | null };
// `here`: the page shows the active branch only. A viewer without an active branch works clinic-wide (every branch role binds one:
// approval_actor, 0048), and the page then reads every branch.
type Rule = { href: (id: string, branch: string | null) => string; roles: Iterable<string> | "all"; here?: boolean };

const BY_TYPE: Partial<Record<string, Rule>> = {
  // The proposer's own request, whatever role they work in now.
  request_approved: { href: (id) => `/saya/permintaan/${id}`, roles: "all" },
  request_declined: { href: (id) => `/saya/permintaan/${id}`, roles: "all" },
  request_ended: { href: (id) => `/saya/permintaan/${id}`, roles: "all" }, // 0583: the visit closed before a decision
  attendance_corrected: { href: () => "/saya/kehadiran", roles: "all" }, // 0480: the person's own hours, with the reason of the correction
  pay_paid: { href: (id) => `/saya/bayaran/${id}`, roles: "all" }, // 0500: the person's own slip
  supplier_account_check: { href: () => "/pembelian/utang/rekening", roles: ["finance", "owner"] }, // 0536
  commission_answered: { href: () => "/saya/komisi#pertanyaan", roles: "all" }, // 0511: the person's own question
  commission_question: { href: () => "/komisi/pertanyaan", roles: ["finance", "manager"], here: true }, // 0511
  commission_paid: { href: (id) => `/saya/komisi/slip/${id}`, roles: "all" }, // 0474: the person's own slip
  // FO bills an approved addition: it waits in Kasir under Tindakan tambahan (FO may not open Permintaan Klinis).
  clinical_request_approved: { href: () => "/kasir", roles: KASIR, here: true },
  addition_unpaid_finished: { href: () => "/kasir", roles: KASIR, here: true },
  complaint_contact_late: { href: () => "/keluhan?hubungi=1", roles: ["manager", "facility_head"], here: true }, // 0494: the manager does not open a clinical complaint
  // An allergy reported outside the intake (0218), an examination given to another doctor (0219).
  allergy_reported: { href: (id) => `/pemeriksaan/${id}`, roles: SHEET, here: true },
  medicine_refused: { href: (id) => `/pemeriksaan/${id}`, roles: SHEET, here: true }, // P03: the patient did not take a prescribed medicine
  pickup_doctor: { href: (id) => `/pemeriksaan/${id}`, roles: SHEET, here: true }, // 0354: sent back by the pharmacist at the rest or a repeat
  exam_handed_over: { href: (id) => `/pemeriksaan/${id}`, roles: SHEET, here: true },
  visit_doctor_changed: { href: (id) => `/pemeriksaan/${id}`, roles: SHEET, here: true }, // 0673
  intake_ready: { href: (id) => `/pemeriksaan/${id}`, roles: SHEET, here: true },
  // A package session counted on the wrong patient (0225): the room answers for its own branch, the cashier side reads every branch.
  session_reversal_asked: { href: (id) => `/permintaan/koreksi-sesi/${id}`, roles: ROOM, here: true },
  session_reversal_record: { href: (id) => `/permintaan/koreksi-sesi/${id}`, roles: ROOM, here: true },
  session_reversal_confirmed: { href: (id) => `/kasir/paket-saldo/koreksi-sesi/${id}`, roles: CORRECTION },
  session_reversal_done: { href: (id) => `/kasir/paket-saldo/koreksi-sesi/${id}`, roles: CORRECTION },
  // 0227: the logbook tab the notice is about.
  kit_problem: { href: () => "/logbook?tab=emergency_kit", roles: LOGBOOK, here: true },
  kit_opened: { href: () => "/logbook?tab=emergency_kit", roles: LOGBOOK, here: true },
  temperature_out: { href: () => "/logbook?tab=temperature", roles: LOGBOOK, here: true },
  waste_near_limit: { href: () => "/logbook?tab=b3_waste", roles: LOGBOOK, here: true },
  // 0231: the supervising doctor opens the checklist of that visit.
  room_needs_doctor: { href: (id) => `/ruang/${id}`, roles: ROOM_PAGE, here: true }, // 0492
  room_time_over: { href: (id) => `/ruang/${id}`, roles: ROOM_PAGE, here: true }, // 0542
  room_patient_changed: { href: (id) => `/ruang/${id}`, roles: ROOM_PAGE, here: true }, // 0674
  supervisor_chosen: { href: (id) => `/ruang/${id}`, roles: ROOM_PAGE, here: true },
  // 0241: the list of what is left. The branch in the address is read for Owner and Admin Pusat; a manager reads their active branch.
  resource_out: { href: (_id, branch) => `/jadwal/terdampak${branch ? `?cabang=${branch}` : ""}`, roles: BOOKERS, here: true }, // 0495
  leave_requested: { href: (_id, branch) => `/jadwal-staf${branch ? `?cabang=${branch}` : ""}#pengajuan`, roles: ROSTER }, // 0384: the page reads every branch of the manager
  branch_practice_changed: { href: () => "/kepatuhan/dokumen", roles: PAPER_READERS }, // 0387
  credential_waiting: { href: () => "/staf?segmen=kredensial&status=menunggu", roles: STAFF_READERS }, // 0576
  staff_left: { href: (id, branch) => `/staf/${id}/pekerjaan${branch ? `?cabang=${branch}` : ""}`, roles: LEFT_WORK_READERS, here: true },
  stock_recalled: { href: (id) => `/stok/item/${id}#batch`, roles: STOCK, here: true }, // 0558: recalled by another branch
  medicine_stopped: { href: (id) => `/kasir/${id}`, roles: KASIR, here: true }, // the bill the money goes back from
  automation_proposed: { href: () => "/otomasi#usulan", roles: ["owner", "admin_pusat"] }, // 0578
  site_text_waiting: { href: (id) => `/situs/perawatan/${id}`, roles: ["owner", "facility_head"] }, // 0578
  clinical_values_changed: { href: () => "/layanan/angka-awal", roles: ["facility_head"], here: true }, // 0344: another branch's doctor confirmed numbers
  package_ending: { href: () => "/kasir/paket-saldo/akan-berakhir", roles: EXTENDERS, here: true },
  online_check_answered: { href: () => "/cek-online?status=selesai", roles: ONLINE_CHECK, here: true }, // 0518: where the message for the patient is copied
};
const BY_KIND: Partial<Record<string, Rule>> = {
  lead: { href: (id) => `/lead/${id}`, roles: LEAD_READERS, here: true }, // 0577
  approval: { href: (id) => `/persetujuan/${id}`, roles: INBOX_READERS },
  clinical_request: { href: (id) => `/permintaan/${id}`, roles: REQUEST, here: true },
  // 0518: the list, where a sign of danger stands first and the desk may look too
  online_check: { href: () => "/cek-online", roles: ONLINE_CHECK, here: true },
  patient_page_request: { href: () => "/jadwal/permintaan-pasien", roles: PATIENT_ASKED, here: true }, // 0507
  complaint_task: { href: (id) => `/keluhan/${id}`, roles: COMPLAINT, here: true },
  clinical_incident: { href: (id) => `/keluhan/insiden/${id}`, roles: INCIDENT, here: true },
  followup_call: { href: (id) => `/keluhan/telepon/${id}`, roles: CALLERS, here: true }, // 0258
  catalog_item: { href: (id) => `/layanan/${id}?tab=klinis`, roles: SERVICE }, // 0258: the numbers of a new version wait for the facility head
  staff_credential: { href: () => "/staf?segmen=kredensial", roles: STAFF_READERS },
  treatment_delegation: { href: () => "/pelimpahan", roles: DELEGATION, here: true },
  competence_letter: { href: () => "/staf/kompetensi", roles: COMPETENCE, here: true },
  branch_paper: { href: () => "/kepatuhan/dokumen", roles: PAPER_READERS },
  site_domain: { href: () => "/situs/alamat", roles: ["owner", "admin_pusat"] }, // 0426
  staff_invitation: { href: () => "/staf?segmen=undangan", roles: INVITATION_READERS },
  account_recovery: { href: () => "/staf", roles: STAFF_READERS },
  branch_device: { href: (id) => `/logbook/alat/${id}`, roles: LOGBOOK, here: true }, // 0367: a reported problem, a warranty near its end
  device_schedule: { href: () => "/logbook", roles: LOGBOOK, here: true },
  waba_account: { href: () => "/pesan/nomor", roles: NUMBER_READERS },
  // A pharmacist or a manager sees the active branch; a clinic-wide role opens the page on the branch of the alert.
  stock_alert: { href: (_id, branch) => `/stok/peringatan${branch ? `?cabang=${branch}` : ""}`, roles: STOCK, here: true },
  stock_item: { href: (id) => `/stok/item/${id}`, roles: STOCK },
  room_refill: { href: () => "/apotek/siapkan#isi-ruang", roles: ["pharmacist"], here: true }, // 0493: a room asks to be refilled
  stock_promo_wish: { href: () => "/situs/promo#usulan", roles: ["marketing"] }, // 0522: a cosmetic that will not be used up
  goods_request: { href: (id) => `/stok/permintaan#${id}`, roles: STOCK, here: true }, // 0496
  stock_wait: { href: () => "/kasir/jual-cepat#ditunggu", roles: ["fo_cashier", "manager"], here: true }, // 0485: what a patient waits for has come in
  depot_transfer: { href: (id) => `/pembelian/transfer/${id}`, roles: PURCHASING, here: true }, // 0247: the sending branch
  // waitlist_list (0114) refuses every branch but the active one; Central CS without an active branch opens any.
  waitlist_entry: { href: (_id, branch) => `/jadwal/tunggu${branch ? `?cabang=${branch}` : ""}`, roles: WAITLIST_READERS, here: true },
  control_visit_request: { href: (_id, branch) => `/jadwal/kontrol${branch ? `?cabang=${branch}` : ""}`, roles: CONTROL, here: true }, // 0238
  patient: { href: (id) => `/pasien/${id}`, roles: PATIENT },
  // 0228: the privacy officers' work, clinic-wide; the copy a patient asked for, at the branch that makes it.
  contact_clearing: { href: (id) => `/privasi/calon-pasien/${id}`, roles: OFFICERS },
  data_subject_request: { href: (id) => `/privasi/permintaan/${id}`, roles: OFFICERS },
  breach: { href: () => "/privasi?bagian=kebocoran", roles: OFFICERS }, // 0553
  record_copy_task: { href: () => "/salinan-rekam-medis", roles: COPY, here: true },
  vendor_invoice: { href: () => "/saya/tagihan-server", roles: VENDOR_BILL },
};

// href: open it; elsewhere: the role may, but at the notification's branch, which is not the active one (the row says so).
export function subjectLink(n: Subject, v: Viewer): { href: string | null; elsewhere: boolean } {
  const rule = BY_TYPE[n.type] ?? BY_KIND[n.subjectKind];
  if (!rule || !UUID.test(n.subjectId) || (rule.roles !== "all" && ![...rule.roles].includes(v.role))) return { href: null, elsewhere: false };
  if (rule.here && n.branchId && v.branchId && n.branchId !== v.branchId) return { href: null, elsewhere: true };
  return { href: rule.href(n.subjectId, n.branchId), elsewhere: false };
}
