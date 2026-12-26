// FW-1 (SYS-2): in a branch in WITA or WIT the screen of the waiting room and Jadwal Saya show the time of that branch; in WIB nothing changes. On
// PostgreSQL through the page's own loader and the rendered page; only the request layer is replaced. Synthetic data (MIG-2).
import type pg from "pg";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { publish } from "../../src/modules/catalog/catalog";
import { activeContext } from "../../src/modules/org/context/context";
import { assignBranch, assignRole, createMembership, resolveContext } from "../../src/modules/org/identity";
import { displayFeed, pairDisplay } from "../../src/modules/visits/queue/queue";
import { createHarness, type Harness, testPool } from "../rls/harness";

process.env.DEPLOY_ENV = "local";
const io = vi.hoisted(() => ({ pool: null as unknown, active: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({ refresh: () => {} }), usePathname: () => "/saya/jadwal" }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: io.active }) }));
const { default: JadwalSaya } = await import("../../src/app/(app)/saya/jadwal/page");
const { Refresh } = await import("../../src/app/layar-antrean/[token]/refresh");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let tenantId: string;
let version: string;
let n = 0;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 4 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Zona Sintetis', 'emkm')`, [tenantId]);
  const o = await person("owner");
  version = (await withTenantContext(app, await resolveContext(app, o.acc, { tenantId, actingRole: "owner" }), (db) => publish(db, { kind: "service", code: "ZONA" }, {
    name: "Facial Zona", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }] } as never, "Layanan baru"))).versionId;
}, 300_000);
afterAll(async () => {
  await app?.end();
  await owner?.end();
  await h?.close();
});
const branch = async (tz: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, $3) returning id`, [tenantId, `Z${++n}`, tz])).rows[0].id as string;
async function person(role: Role, ...branches: string[]) {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`zona${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId, accountId: acc, displayName: `Staf Zona ${n}` });
  const rid = await assignRole(h.admin, { tenantId, staffId, role });
  for (const b of branches) await assignBranch(h.admin, { tenantId, staffRoleId: rid, branchId: b });
  return { acc, staffId };
}
const day = (tz: string, plus: number) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(Date.now() + plus * 86_400_000));

describe.each([["Asia/Jakarta", "WIB", "+07:00"], ["Asia/Makassar", "WITA", "+08:00"], ["Asia/Jayapura", "WIT", "+09:00"]])("a branch in %s", (tz, zone, offset) => {
  it(`the screen's clock runs in ${zone}`, async () => {
    const b = await branch(tz);
    const m = await person("manager", b);
    const { token } = await withTenantContext(app, await resolveContext(app, m.acc, { tenantId, actingRole: "manager", activeBranchId: b }), (db) => pairDisplay(db, crypto.randomUUID(), null, "TV Zona"));
    const feed = await displayFeed(app, token!);
    expect(feed!.timezone).toBe(tz);
    const html = renderToStaticMarkup(createElement(Refresh, { voice: false, current: "", now: Date.parse(`2026-12-25T09:05:00${offset}`), tz: feed!.timezone }));
    expect(html).toContain(`>09.05 ${zone}</p>`);
  });

  it(`Jadwal Saya writes the appointment in ${zone}, on the branch's day, and names the zone of a shift elsewhere`, async () => {
    const [here, there] = [await branch(tz), await branch(tz === "Asia/Jakarta" ? "Asia/Makassar" : "Asia/Jakarta")];
    const doc = await person("doctor", here, there);
    // 00.30 at the branch: in WITA and WIT that is still the day before in Jakarta.
    const starts = new Date(`${day(tz, 3)}T00:30:00${offset}`);
    const p = (await h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $4, 'Pasien Zona', '1990-01-01', 'female', 'newborn_via_guardian', 'Fixture', 'islam', 'Karyawan', 's1', 'kawin', $2, $3, 'fo_cashier') returning id`, [tenantId, here, doc.staffId, `RM-${900000 + ++n}`])).rows[0].id as string;
    const colleague = await person("doctor", there);
    const booked = async (b: string, who: string, at: Date) => (await h.admin.query(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
       values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`, [tenantId, b, p, version, who, at, new Date(at.getTime() + 1_800_000)])).rows[0].id as string;
    const first = await booked(here, doc.staffId, starts);
    // the other branch: on its own clock and day, and only the caller's own (AU-front-12)
    const [thereZone, thereOffset] = zone === "WIB" ? ["WITA", "+08:00"] : ["WIB", "+07:00"];
    const second = await booked(there, doc.staffId, new Date(`${day(tz, 3)}T14:00:00${thereOffset}`));
    const notMine = await booked(there, colleague.staffId, new Date(`${day(tz, 3)}T16:00:00${thereOffset}`));
    for (const b of [here, there]) await h.admin.query(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, $4, $5, $6, 'work', $3)`, [tenantId, b, doc.staffId, day(tz, 3), ...(b === here ? ["08:00", "12:00"] : ["13:00", "17:00"])]);
    io.active = await activeContext(app, doc.acc, { tenantId, role: "doctor", branchId: here });
    const el = (JadwalSaya() as unknown as { props: { children: { props: { children: { type: () => Promise<React.ReactElement> } } } } }).props.children.props.children;
    const html = renderToStaticMarkup(await el.type());
    expect(html).toContain(`14 hari ke depan (${zone})`);
    expect(html).toContain("00.30–01.00");
    expect([first, second, notMine].map((id) => html.includes(`href="/jadwal/${id}"`))).toEqual([true, true, false]);
    expect(html).toContain(`14.00–14.30 ${thereZone}`);
    expect(html).not.toContain("ganti cabang");
    expect(html).toContain("08.00–12.00 · ");
    expect(html).toContain(`13.00–17.00 ${zone === "WIB" ? "WITA" : "WIB"} · `);
    const title = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day(tz, 3)}T00:00:00Z`));
    expect(html.match(/<h2[^>]*>[^<]*<\/h2>/g)!.join()).toContain(title);
    expect(html.match(/aria-label="Janji [^"]*"/g)).toEqual([`aria-label="Janji ${title}"`]);
  });
});
