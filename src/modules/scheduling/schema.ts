// Staff schedules (PR-48, DATA-16, UX-33; T-043). Policy kind: branch-scoped. Shifts are branch-local
// dates and times (the branch timezone gives the instant); a break lies inside a work shift. Leave is
// recorded per branch and cancelled, never deleted. Written only by roster_set_week, leave_add and
// leave_cancel (migration 0060); the past (before today in branch time) is kept as it was.
import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, foreignKey, index, integer, pgTable, text, time, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { catalogItems, catalogVersions } from "../catalog/schema";
import { branches, staff, tenants } from "../org/schema";
import { patients } from "../patients/schema";

export const SHIFT_KINDS = ["work", "break"] as const;
export const LEAVE_KINDS = ["leave", "sick", "absent"] as const;

export const staffShifts = pgTable(
  "staff_shifts",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    shiftDate: date("shift_date").notNull(),
    starts: time("starts").notNull(),
    ends: time("ends").notNull(), // 24:00 stored as 23:59:59.999999 (as branch_hours, DEC-051)
    kind: text("kind", { enum: SHIFT_KINDS }).notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("staff_shifts_tenant_id_id_key").on(t.tenantId, t.id),
    index("staff_shifts_branch_date_idx").on(t.tenantId, t.branchId, t.shiftDate),
    index("staff_shifts_staff_date_idx").on(t.tenantId, t.staffId, t.shiftDate),
    check("staff_shifts_kind_check", sql`${t.kind} in ('work','break')`),
    check("staff_shifts_range_check", sql`${t.starts} < ${t.ends}`),
  ],
);

export const staffLeave = pgTable(
  "staff_leave",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    kind: text("kind", { enum: LEAVE_KINDS }).notNull(),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    reason: text("reason").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by"),
    cancelReason: text("cancel_reason"),
    plannedTo: date("planned_to"), // set when someone is back early (0341): to_date is then the last day taken
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.staffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.cancelledBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("staff_leave_tenant_id_id_key").on(t.tenantId, t.id),
    index("staff_leave_branch_idx").on(t.tenantId, t.branchId, t.fromDate),
    check("staff_leave_kind_check", sql`${t.kind} in ('leave','sick','absent')`),
    check("staff_leave_range_check", sql`${t.fromDate} <= ${t.toDate} and ${t.toDate} - ${t.fromDate} <= 366`),
    check("staff_leave_reason_check", sql`length(btrim(${t.reason})) between 3 and 500`),
    check("staff_leave_cancel_check", sql`(${t.cancelledAt} is null and ${t.cancelledBy} is null and ${t.cancelReason} is null)
      or (${t.cancelledAt} is not null and ${t.cancelledBy} is not null and ${t.cancelReason} is not null and length(btrim(${t.cancelReason})) between 3 and 500)`),
  ],
);

// A leave asked by the person themselves (0384): written and read by the leave_request_* functions only; the CHECKs and foreign keys live in the migration.
export const leaveRequests = pgTable("leave_requests", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  kind: text("kind", { enum: LEAVE_KINDS }).notNull(),
  fromDate: date("from_date").notNull(),
  toDate: date("to_date").notNull(),
  note: text("note"),
  state: text("state", { enum: ["pending", "approved", "declined", "cancelled"] }).notNull().default("pending"),
  requestedBy: uuid("requested_by").notNull(),
  requestedAs: text("requested_as").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  decidedBy: uuid("decided_by"),
  decidedAs: text("decided_as"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decisionReason: text("decision_reason"),
  leaveId: uuid("leave_id"), // the staff_leave row an approval made
}, (t) => [
  unique("leave_requests_tenant_id_id_key").on(t.tenantId, t.id),
  index("leave_requests_branch_idx").on(t.tenantId, t.branchId, t.state, t.fromDate),
  index("leave_requests_person_idx").on(t.tenantId, t.requestedBy, t.requestedAt.desc()),
]);

// A person, a room or a device that cannot be used from a moment until a moment (0495, FF-2). ends_at null: until further notice (room, device). Ended, never deleted.
export const resourceOutages = pgTable("resource_outages", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  kind: text("kind", { enum: ["staff", "room", "device"] }).notNull(),
  resourceId: uuid("resource_id").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  note: text("note"),
  recordedBy: uuid("recorded_by").notNull(),
  recordedAs: text("recorded_as").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  endedBy: uuid("ended_by"),
  endedAs: text("ended_as"),
}, (t) => [
  unique("resource_outages_tenant_id_id_key").on(t.tenantId, t.id),
  index("resource_outages_resource_idx").on(t.tenantId, t.kind, t.resourceId),
]);

// Appointments that belong together (0520): several services of one visit, a course, friends. The CHECK and foreign keys live in the migration.
export const appointmentLinks = pgTable("appointment_links", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  linkId: uuid("link_id").notNull(),
  kind: text("kind", { enum: ["visit", "course", "friends"] }).notNull(),
  appointmentId: uuid("appointment_id").notNull(),
  linkedBy: uuid("linked_by"),
  linkedAs: text("linked_as").notNull(),
  linkedAt: timestamp("linked_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [
  unique("appointment_links_tenant_id_id_key").on(t.tenantId, t.id),
  unique("appointment_links_one_key").on(t.tenantId, t.kind, t.appointmentId),
  index("appointment_links_link_idx").on(t.tenantId, t.linkId),
]);

// A call before the appointment that nobody answered (0385): written by appointment_call_note only, never changed; the CHECK and foreign keys live in the migration.
export const appointmentCallAttempts = pgTable("appointment_call_attempts", {
  id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
  tenantId: uuid("tenant_id").notNull(),
  branchId: uuid("branch_id").notNull(),
  appointmentId: uuid("appointment_id").notNull(),
  madeBy: uuid("made_by").notNull(),
  madeAs: text("made_as").notNull(),
  madeAt: timestamp("made_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  outcome: text("outcome", { enum: ["unanswered", "agreed"] }).notNull().default("unanswered"), // 0495: agreed to the colleague who takes over
}, (t) => [
  unique("appointment_call_attempts_tenant_id_id_key").on(t.tenantId, t.id),
  index("appointment_call_attempts_appointment_idx").on(t.tenantId, t.appointmentId, t.madeAt),
]);

// Appointments and resource reservations (PR-6, DATA-16; T-044, DEC-054). An appointment stores the
// catalog version used and the slot (prep + treatment + buffer); its reservations hold the performer,
// the room and the device taken, and an exclusion constraint (migration 0061, btree_gist) refuses
// overlapping active reservations of one resource. Staff are reserved across branches (one person, one
// place). In T-044 an appointment is held (DP pending, SET-17) or booked; later states are T-045's.
// T-045 (PR-83, DEC-055): the later states. Arrived is set by check-in (T-047).
export const APPOINTMENT_STATES = ["held", "booked", "confirmed", "arrived", "no_show", "cancelled", "rescheduled"] as const;
export const BOOKING_CHANNELS = ["walk_in", "phone", "whatsapp", "staff", "online"] as const;
export const RESERVATION_KINDS = ["staff", "room", "device"] as const;

export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    catalogVersionId: uuid("catalog_version_id").notNull(),
    performerStaffId: uuid("performer_staff_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    state: text("state", { enum: APPOINTMENT_STATES }).notNull(),
    holdUntil: timestamp("hold_until", { withTimezone: true }),
    channel: text("channel", { enum: BOOKING_CHANNELS }).notNull(),
    source: text("source"),
    campaign: text("campaign"),
    note: text("note"),
    createdBy: uuid("created_by"),
    createdAs: text("created_as").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    stateReason: text("state_reason"),
    stateChangedAt: timestamp("state_changed_at", { withTimezone: true }),
    stateChangedBy: uuid("state_changed_by"),
    rescheduledTo: uuid("rescheduled_to"),
    cancelCause: text("cancel_cause", { enum: ["clinic", "doctor"] }), // 0235: only when the clinic cancelled (K12)
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "appointments_state_changed_by_fk", columns: [t.tenantId, t.stateChangedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "appointments_rescheduled_to_fk", columns: [t.tenantId, t.branchId, t.rescheduledTo], foreignColumns: [t.tenantId, t.branchId, t.id] }).onDelete("restrict"),
    foreignKey({ name: "appointments_patient_fk", columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ name: "appointments_version_fk", columns: [t.tenantId, t.catalogVersionId], foreignColumns: [catalogVersions.tenantId, catalogVersions.id] }).onDelete("restrict"),
    foreignKey({ name: "appointments_performer_fk", columns: [t.tenantId, t.performerStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ name: "appointments_created_by_fk", columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("appointments_tenant_id_id_key").on(t.tenantId, t.id),
    unique("appointments_tenant_branch_id_key").on(t.tenantId, t.branchId, t.id),
    index("appointments_branch_start_idx").on(t.tenantId, t.branchId, t.startsAt),
    index("appointments_patient_idx").on(t.tenantId, t.patientId, t.startsAt),
    check("appointments_range_check", sql`${t.startsAt} < ${t.endsAt}`),
    // T-095 (plan r1 P1-2): a patient's Konfirmasi reply confirms without a staff actor — state_changed_by may be null for confirmed only
    check("appointments_state_check", sql`${t.state} in ('held','booked','confirmed','arrived','no_show','cancelled','rescheduled')
      and ((${t.state} = 'held') = (${t.holdUntil} is not null))
      and (${t.stateReason} is null or ${t.state} in ('cancelled','rescheduled') and length(btrim(${t.stateReason})) between 3 and 500) and (${t.state} <> 'cancelled' or ${t.stateReason} is not null)
      and ((${t.state} = 'rescheduled') = (${t.rescheduledTo} is not null and ${t.rescheduledTo} <> ${t.id}))
      and ((${t.state} in ('confirmed','arrived','no_show','cancelled','rescheduled')) = (${t.stateChangedAt} is not null))
      and (${t.state} in ('confirmed','arrived','no_show','cancelled','rescheduled') or ${t.stateChangedBy} is null)
      and (${t.state} in ('held','booked','confirmed') or ${t.stateChangedBy} is not null or ${t.state} in ('cancelled','rescheduled') and ${t.stateReason} like '%lewat Halaman Pasien%')`), // 0507: by the patient herself
    check("appointments_channel_check", sql`${t.channel} in ('walk_in','phone','whatsapp','staff','online')`),
    check("appointments_source_check", sql`(${t.source} is null or ${t.source} ~ '^[a-z0-9][a-z0-9_-]{0,39}$') and (${t.campaign} is null or ${t.campaign} ~ '^[a-z0-9][a-z0-9_-]{0,39}$')`),
    check("appointments_note_check", sql`${t.note} is null or length(${t.note}) <= 500`),
    check(
      "appointments_created_as_check",
      sql`(${t.createdAs} in ('owner','admin_pusat','manager','fo_cashier','central_cs') and ${t.createdBy} is not null) or (${t.createdAs} = 'patient_online' and ${t.createdBy} is null)`,
    ),
  ],
);

export const resourceReservations = pgTable(
  "resource_reservations",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    appointmentId: uuid("appointment_id").notNull(),
    kind: text("kind", { enum: RESERVATION_KINDS }).notNull(),
    resourceId: uuid("resource_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ name: "resource_reservations_appointment_fk", columns: [t.tenantId, t.branchId, t.appointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    unique("resource_reservations_tenant_id_id_key").on(t.tenantId, t.id),
    // One active row per resource of an appointment (a service may need several device types or room kinds; impl review r1 P1): held by the
    // exclusion constraint of 0061 since 0275, because a performer who takes an appointment over again has a released row. The guard allows only
    // the performer as the staff row.
    index("resource_reservations_appointment_idx").on(t.tenantId, t.appointmentId),
    check("resource_reservations_kind_check", sql`${t.kind} in ('staff','room','device')`),
    check("resource_reservations_range_check", sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

// T-099 (PR-81; plan docs/tasks/T-099.md; DEC-111): the waitlist for a service (a catalog item, not a version) at a branch. No free text
// ; the wishes of FF-7 (0540) are days, parts of the day and a person. A cancelled or rescheduled future slot offers the oldest waiting entry (a trigger, ids only).
export const WAITLIST_STATES = ["waiting", "offered", "booked", "removed"] as const;
export const WAITLIST_RECORDERS = ["owner", "admin_pusat", "manager", "fo_cashier", "central_cs"] as const;
export const waitlistEntries = pgTable(
  "waitlist_entries",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    itemId: uuid("item_id").notNull(),
    state: text("state", { enum: WAITLIST_STATES }).notNull().default("waiting"),
    offeredAppointmentId: uuid("offered_appointment_id"),
    offeredAt: timestamp("offered_at", { withTimezone: true }),
    bookedAppointmentId: uuid("booked_appointment_id"),
    commandKey: text("command_key").notNull(),
    createdBy: uuid("created_by").notNull(),
    createdAs: text("created_as", { enum: WAITLIST_RECORDERS }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    closedBy: uuid("closed_by"),
    closedAs: text("closed_as"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeReason: text("close_reason"),
    wishDays: integer("wish_days").array(), // 0 = Sunday; null: every day
    wishParts: text("wish_parts").array(), // pagi (until 12.00), siang (until 15.00), sore
    wishStaffId: uuid("wish_staff_id"),
  },
  (t) => [
    unique("waitlist_entries_tenant_id_id_key").on(t.tenantId, t.id),
    unique("waitlist_entries_command_key").on(t.tenantId, t.commandKey),
    uniqueIndex("waitlist_entries_one_open").on(t.tenantId, t.patientId, t.branchId, t.itemId).where(sql`${t.state} in ('waiting','offered')`),
    uniqueIndex("waitlist_entries_one_offer_per_slot").on(t.tenantId, t.offeredAppointmentId).where(sql`${t.state} = 'offered'`),
    index("waitlist_entries_queue_idx").on(t.tenantId, t.branchId, t.itemId, t.state, t.createdAt),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.patientId], foreignColumns: [patients.tenantId, patients.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.itemId], foreignColumns: [catalogItems.tenantId, catalogItems.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId, t.offeredAppointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId, t.bookedAppointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.createdBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.closedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    check("waitlist_entries_check", sql`${t.state} in ('waiting','offered','booked','removed')
      and ${t.commandKey} ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and (${t.state} = 'offered') = (${t.offeredAppointmentId} is not null and ${t.offeredAt} is not null)
      and (${t.state} = 'booked') = (${t.bookedAppointmentId} is not null)
      and (${t.state} in ('waiting','offered')) = (${t.closedAt} is null)
      and ((${t.closedBy} is null) = (${t.closedAs} is null)) and ((${t.closedAt} is null) = (${t.closeReason} is null))
      and (${t.closeReason} is null or ${t.state} = ${t.closeReason})`),
    foreignKey({ columns: [t.tenantId, t.wishStaffId], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    check("waitlist_entries_wish_check", sql`(${t.wishDays} is null or cardinality(${t.wishDays}) between 1 and 6 and ${t.wishDays} <@ array[0,1,2,3,4,5,6])
      and (${t.wishParts} is null or cardinality(${t.wishParts}) between 1 and 2 and ${t.wishParts} <@ array['pagi','siang','sore'])`),
  ],
);
// FF-7 (0540): every offer of a freed place and how it ended; a patient is asked once for a place. Ends once, never deleted.
export const waitlistOffers = pgTable(
  "waitlist_offers",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    entryId: uuid("entry_id").notNull(),
    appointmentId: uuid("appointment_id").notNull(),
    offeredAt: timestamp("offered_at", { withTimezone: true }).notNull(),
    outcome: text("outcome", { enum: ["declined", "lapsed", "taken", "booked"] }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: uuid("ended_by"),
  },
  (t) => [
    unique("waitlist_offers_tenant_id_id_key").on(t.tenantId, t.id),
    unique("waitlist_offers_once_key").on(t.tenantId, t.entryId, t.appointmentId),
    index("waitlist_offers_appointment_idx").on(t.tenantId, t.appointmentId),
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.entryId], foreignColumns: [waitlistEntries.tenantId, waitlistEntries.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.branchId, t.appointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    foreignKey({ columns: [t.tenantId, t.endedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    check("waitlist_offers_check", sql`(${t.outcome} is null) = (${t.endedAt} is null) and (${t.outcome} is null or ${t.outcome} in ('declined','lapsed','taken','booked'))`),
  ],
);
// P08 (0277): what the front office noted about a late patient. `expected`: the later time of the same day; the booked time itself never changes.
export const appointmentLateNotes = pgTable(
  "appointment_late_notes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    appointmentId: uuid("appointment_id").notNull(),
    kind: text("kind", { enum: ["released", "expected", "no_room"] }).notNull(),
    expectedAt: timestamp("expected_at", { withTimezone: true }),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "appointment_late_notes_appointment_fk", columns: [t.tenantId, t.branchId, t.appointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    foreignKey({ name: "appointment_late_notes_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("appointment_late_notes_tenant_id_id_key").on(t.tenantId, t.id),
    index("appointment_late_notes_appointment_idx").on(t.tenantId, t.appointmentId, t.recordedAt),
    check("appointment_late_notes_check", sql`${t.kind} in ('released','expected','no_room') and (${t.kind} = 'expected') = (${t.expectedAt} is not null)`),
  ],
);
// What was done with an unpaid online hold: once per kind. Money is only written down here; it enters the books at the Kasir.
export const bookingHoldNotes = pgTable(
  "booking_hold_notes",
  {
    id: uuid("id").primaryKey().default(sql`uuid_generate_v7()`),
    tenantId: uuid("tenant_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    appointmentId: uuid("appointment_id").notNull(),
    kind: text("kind", { enum: ["proof", "ended", "waived", "rebooked", "late_money"] }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    amount: bigint("amount", { mode: "number" }),
    reference: text("reference"),
    outcome: text("outcome", { enum: ["same_time", "other_time", "balance", "refund"] }),
    reason: text("reason"),
    newAppointmentId: uuid("new_appointment_id"),
    recordedBy: uuid("recorded_by").notNull(),
    recordedAs: text("recorded_as").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_hold_notes_appointment_fk", columns: [t.tenantId, t.branchId, t.appointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_hold_notes_new_appointment_fk", columns: [t.tenantId, t.branchId, t.newAppointmentId], foreignColumns: [appointments.tenantId, appointments.branchId, appointments.id] }).onDelete("restrict"),
    foreignKey({ name: "booking_hold_notes_recorded_by_fk", columns: [t.tenantId, t.recordedBy], foreignColumns: [staff.tenantId, staff.id] }).onDelete("restrict"),
    unique("booking_hold_notes_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("booking_hold_notes_once_key").on(t.tenantId, t.appointmentId, t.kind),
    uniqueIndex("booking_hold_notes_late_reference_key").on(t.tenantId, sql`upper(${t.reference})`).where(sql`${t.kind} = 'late_money'`),
    check("booking_hold_notes_check", sql`${t.kind} in ('proof','ended','waived','rebooked','late_money')
      and (${t.kind} = 'late_money') = (${t.amount} is not null and ${t.outcome} is not null)
      and (${t.amount} is null or ${t.amount} between 1 and 1000000000000)
      and (${t.outcome} is null or ${t.outcome} in ('same_time','other_time','balance','refund'))
      and (${t.kind} in ('proof','late_money')) = (${t.reference} is not null and ${t.sentAt} is not null)
      and (${t.reference} is null or ${t.reference} ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$')
      and (${t.kind} in ('ended','waived')) = (${t.reason} is not null) and (${t.reason} is null or length(btrim(${t.reason})) between 3 and 300)
      and (${t.kind} = 'rebooked') = (${t.newAppointmentId} is not null)`),
  ],
);
