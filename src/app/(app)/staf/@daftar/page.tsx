// The list of Staf & Undangan (UX-3, 19 §2.10), beside the open staff member from t4 (../layout.tsx): segments Staf · Undangan · Kredensial, plus
// Akses (Pengguna & Akses). Owner and Admin Pusat manage; manager and facility head view. Undangan has no record to open, so it fills the page.
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PersiapanScene } from "../../../../components/art/scenes";
import { besideTabs, ROLE_LABEL } from "../../../../components/shell/nav";
import { pageOf, Pager } from "../../../../components/templates/data-table";
import { FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_LABEL } from "../../../../components/ui/form-styles";
import { PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { completeSet, credentialStatus, statusBadge } from "../../../../modules/org/licences/licences";
import type { Role } from "../../../../auth/policy";
import { certificateBranches, CLINICAL_ROLES, INVITATION_READERS, loadStaffPage, permitBranches } from "../../../../modules/org/staff/page-data";
import { InviteRowActions, DecideRoleRequest, InviteSheet } from "../forms";
import { bracketRole, roleChoices } from "../roles";
import { matches, STATUS_FILTERS } from "../status-filter";

const SEGMENTS = [
  { key: "staf", label: "Semua staf" },
  { key: "undangan", label: "Undangan" },
  { key: "kredensial", label: "Kredensial" },
] as const;
// The person who works here is the one looked for: who left stands behind the filter, and an invitation that was taken up is done.
const STAFF_STATES = [["aktif", "Aktif"], ["berakhir", "Sudah berhenti"], ["semua", "Semua"]] as const;
const INVITE_STATES = [["belum", "Belum diterima"], ["accepted", "Diterima"], ["cancelled", "Dibatalkan"], ["semua", "Semua"]] as const;
const chosen = <T extends readonly (readonly [string, string])[]>(of: T, v: unknown): T[number] => of.find(([k]) => k === v) ?? of[0];
const PAGE = 25;
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const seg = typeof q.segmen === "string" && SEGMENTS.some((s) => s.key === q.segmen) ? q.segmen : "staf";
  const page = await loadStaffPage();
  if (page.kind === "redirect") redirect(page.to);
  if (page.kind === "forbidden") return <PermissionState title="Data Staf" object="data staf" page="/staf" />;
  const branchName = new Map(page.branches.map((b) => [b.id, b.name]));
  const segments = besideTabs(page.role, "data-staf", SEGMENTS.filter((s) => s.key !== "undangan" || page.canManage).map((s) => ({
    label: s.label,
    href: `/staf?segmen=${s.key}`,
    active: s.key === seg,
  })));
  const inviteRoles = roleChoices(page.isOwner);

  if (seg === "undangan" && !page.canManage) {
    return <ListPage as="section" title="Undangan" back={{ label: "Data Staf", href: "/staf" }} state={{ kind: "permission", object: "undangan staf", roles: INVITATION_READERS as Role[], role: page.role }} />;
  }
  // Undangan is a tab of the menu's own tab bar for everyone who may open it, so no second row stands here.
  if (seg === "undangan") {
    const state = chosen(INVITE_STATES, q.status);
    const inState = (i: (typeof page.invitations)[number], k: string) => k === "semua" || (k === "belum" ? i.state === "pending" || i.state === "expired" : i.state === k);
    const invitations = page.invitations.filter((i) => inState(i, state[0]));
    const badge = (i: (typeof page.invitations)[number]) => (
      <StatusBadge tone={i.state === "pending" ? "warning" : i.state === "accepted" ? "success" : "neutral"}>
        {i.state === "pending" ? "Menunggu" : i.state === "accepted" ? "Diterima" : i.state === "expired" ? "Kedaluwarsa" : "Dibatalkan"}
      </StatusBadge>
    );
    return (
      <ListPage noun="undangan"
        as="section"
        title="Undangan"
        subtitle="Orang yang diundang bekerja di klinik ini."
        actionSlot={<InviteSheet roles={inviteRoles} branches={page.branches.filter((b) => !b.closed)} ctx={page.ctx} />}
        toolbar={page.invitations.length > 0 && (
          <form method="get" action="/staf" aria-label="Filter undangan" className={FILTER_FORM}>
            <input type="hidden" name="segmen" value="undangan" />
            <FilterFields applied={state === INVITE_STATES[0] ? [] : [{ label: `Status: ${state[1]}`, clearHref: "/staf?segmen=undangan" }]}>
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor="status-undangan" className={FIELD_LABEL}>Status undangan</label>
                <FormSelect id="status-undangan" name="status" defaultValue={state[0]}>
                  {INVITE_STATES.map(([k, l]) => <option key={k} value={k}>{`${l} (${page.invitations.filter((i) => inState(i, k)).length})`}</option>)}
                </FormSelect>
              </div>
            </FilterFields>
          </form>
        )}
        state={page.invitations.length === 0 ? { kind: "empty", message: "Belum ada undangan." }
          : invitations.length === 0 ? (state === INVITE_STATES[0]
            ? { kind: "empty", message: "Semua undangan sudah selesai. Yang sudah diterima ada di Filter." }
            : { kind: "filtered-empty", message: "Tidak ada undangan dengan status ini.", clearHref: "/staf?segmen=undangan" })
          : { kind: "rows" }}
      >
        <RowList label="Undangan">
          {invitations.map((i) => (
            <WorkRow key={i.id} person name={i.name} badge={badge(i)}
              detail={[
                i.email,
                i.roles.map((r) => ROLE_LABEL[r]).join(", "),
                page.branches.filter((b) => i.branchIds.includes(b.id)).map((b) => b.name).join(", "),
                i.returns ? `kembali bekerja mulai ${fmt.format(new Date(`${i.returns}T00:00:00Z`))}` : "",
                i.state === "pending" ? `berlaku sampai ${fmt.format(i.expiresAt)}` : i.state === "expired" ? `berakhir ${fmt.format(i.expiresAt)}` : "",
              ].filter(Boolean).join(" · ")}
              more={(i.state === "pending" || i.state === "expired") && <InviteRowActions id={i.id} name={i.name} open={i.state === "pending"} ctx={page.ctx} />} />
          ))}
        </RowList>
      </ListPage>
    );
  }

  if (seg === "kredensial") {
    const filter = STATUS_FILTERS.find((x) => x.key === q.status) ?? STATUS_FILTERS[0];
    const rows = page.clinical.map((s) => {
      const own = page.credentials.filter((c) => c.staffId === s.staffId);
      return { s, st: credentialStatus(own, page.today), complete: completeSet(own, page.today, permitBranches(s, page.branches.map((b) => b.id)), certificateBranches(s)) };
    });
    const shown = rows.filter((r) => matches(filter.key, r));
    const rolesOf = (s: (typeof page.clinical)[number]) => s.roles.map((r) => ROLE_LABEL[r.role]).join(", ");
    return (
      <ListPage noun="staf"
        pane
        as="section"
        title="Kredensial"
        subtitle="Surat izin (STR dan SIP) staf klinis dan masa berlakunya."
        filters={segments}
        toolbar={
          <form method="get" action="/staf" aria-label="Filter kredensial" className={FILTER_FORM}>
            <input type="hidden" name="segmen" value="kredensial" />
            <FilterFields applied={filter.key === "semua" ? [] : [{ label: `Status: ${filter.label}`, clearHref: "/staf?segmen=kredensial" }]}>
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor="status-kredensial" className={FIELD_LABEL}>Status kredensial</label>
                <FormSelect id="status-kredensial" name="status" defaultValue={filter.key}>
                  {STATUS_FILTERS.map((x) => <option key={x.key} value={x.key}>{`${x.label} (${rows.filter((r) => matches(x.key, r)).length})`}</option>)}
                </FormSelect>
              </div>
            </FilterFields>
          </form>
        }
        state={
          rows.length === 0 ? { kind: "empty", message: "Belum ada staf klinis. Undang dokter, perawat, terapis, atau apoteker dulu; izinnya dicatat setelah undangannya diterima.", ...(page.canManage ? { action: "Buka Staf", actionHref: "/staf" } : {}) }
          : shown.length === 0 ? { kind: "filtered-empty", message: "Tidak ada staf klinis dengan status ini.", clearHref: "/staf?segmen=kredensial" }
          : { kind: "rows" }
        }
      >
        <TableOrRows
          label="Status kredensial"
          rows={shown}
          rowKey={({ s }) => s.staffId}
          columns={[
            { id: "nama", label: "Nama", cell: ({ s }) => <PersonCell name={s.name} staffId={s.staffId} role={bracketRole(s.roles)} href={`/staf/${s.staffId}?bagian=izin`} /> },
            { id: "peran", label: "Peran", cell: ({ s }) => rolesOf(s) },
            { id: "status", label: "Status kredensial", cell: ({ st }) => { const b = statusBadge(st); return <StatusBadge tone={b.tone}>{b.label}</StatusBadge>; } },
          ]}
          row={({ s, st }) => {
            const b = statusBadge(st);
            return <WorkRow key={s.staffId} person staffId={s.staffId} name={s.name} role={bracketRole(s.roles)} href={`/staf/${s.staffId}?bagian=izin`} detail={rolesOf(s)} badge={<StatusBadge tone={b.tone}>{b.label}</StatusBadge>} />;
          }}
        />
      </ListPage>
    );
  }

  // NAV-4 search (audit E2-14): name or role label, case-insensitive, server-side.
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const needle = cari.toLocaleLowerCase("id");
  // Audit V-R5 P2: a clinical staff row carries its credential state; the phone row only when it needs attention.
  const clinicalIds = new Set(page.clinical.map((c) => c.staffId));
  const credential = (id: string) => (clinicalIds.has(id) ? statusBadge(credentialStatus(page.credentials.filter((c) => c.staffId === id), page.today)) : null);
  // Without a badge: `clinical` holds active members only, and for a branch viewer only those with a clinical role at their branch.
  const noCredential = (s: (typeof page.staff)[number]) => (s.active && s.roles.some((r) => CLINICAL_ROLES.includes(r.role)) ? "Klinis di cabang lain"
    : <><span aria-hidden="true">-</span><span className="sr-only">Tidak perlu</span></>);
  const branchesOf = (r: (typeof page.staff)[number]["roles"][number]) => r.branchIds.map((b) => branchName.get(b) ?? "cabang lain").join(", ");
  const roleText = (r: (typeof page.staff)[number]["roles"][number]) => `${ROLE_LABEL[r.role]}${r.branchIds.length ? ` (${branchesOf(r)})` : ""}`;
  const state = chosen(STAFF_STATES, q.status);
  const cabang = page.branches.length > 1 ? page.branches.find((b) => b.id === q.cabang) : undefined;
  const inState = (s: (typeof page.staff)[number], k: string) => k === "semua" || s.active === (k === "aktif");
  const found = page.staff.filter((s) => (!cabang || s.roles.some((r) => r.branchIds.includes(cabang.id))) && (!cari || [s.name, ...s.roles.map((r) => ROLE_LABEL[r.role] ?? r.role)].join(" ").toLocaleLowerCase("id").includes(needle)));
  const staff = found.filter((s) => inState(s, state[0]));
  const others = found.length - staff.length;
  const href = (o: { cari?: string; status?: string; cabang?: string; hal?: string }) => { const u = new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => !!e[1])).toString(); return u ? `/staf?${u}` : "/staf"; };
  const keep = { cari: cari || undefined, status: state === STAFF_STATES[0] ? undefined : state[0], cabang: cabang?.id };
  const at = pageOf(staff, q.hal, PAGE);
  const list = (
    <TableOrRows
      label="Daftar staf"
      rows={at.rows}
      rowKey={(s) => s.staffId}
      columns={[
        { id: "nama", label: "Nama", cell: (s) => <PersonCell name={s.name} staffId={s.staffId} role={bracketRole(s.roles)} href={`/staf/${s.staffId}`} /> },
        // One line per role: two roles can hold different branches.
        { id: "peran", label: "Peran dan cabang", off: (s) => s.roles.length === 0, cell: (s) => (s.roles.length === 0 ? "Tanpa peran" : (
          <span className="grid min-w-0 gap-1">
            {s.roles.map((r) => (
              <span key={r.role} className="grid min-w-0 [overflow-wrap:anywhere]">
                <span>{ROLE_LABEL[r.role]}</span>{" "}
                {r.branchIds.length > 0 && <span className="text-xs leading-4 text-muted-foreground">{branchesOf(r)}</span>}
              </span>
            ))}
          </span>
        )) },
        { id: "kredensial", label: "Kredensial", off: (s) => !credential(s.staffId), cell: (s) => { const b = credential(s.staffId); return b ? <StatusBadge tone={b.tone}>{b.label}</StatusBadge> : noCredential(s); } },
        // while the list holds active people only, "Aktif" on every row says nothing
        ...(state === STAFF_STATES[0] ? [] : [{ id: "status", label: "Status", cell: (s: (typeof page.staff)[number]) => <StatusBadge tone={s.active ? "success" : "neutral"}>{s.active ? "Aktif" : "Berakhir"}</StatusBadge> }]),
      ]}
      row={(s) => {
        const b = s.active ? credential(s.staffId) : null;
        return (
          <WorkRow key={s.staffId} person staffId={s.staffId} name={s.name} role={bracketRole(s.roles)} href={`/staf/${s.staffId}`} detail={s.roles.map(roleText).join(" · ") || "Tanpa peran"}
            badge={s.active ? b && b.tone !== "success" && <StatusBadge tone={b.tone}>{b.label}</StatusBadge> : <StatusBadge tone="neutral">Berakhir</StatusBadge>} />
        );
      }}
    />
  );
  return (
    <ListPage noun="staf"
      pane
      as="section"
      title="Data Staf"
      subtitle="Semua orang yang bekerja di klinik ini, dengan peran dan cabangnya."
      actionSlot={page.canManage && <InviteSheet roles={inviteRoles} branches={page.branches.filter((b) => !b.closed)} ctx={page.ctx} />}
      search={{ name: "cari", label: "Cari nama atau peran", value: cari || undefined, action: "/staf", keep: Object.fromEntries(Object.entries({ status: keep.status, cabang: keep.cabang }).filter((e): e is [string, string] => !!e[1])) }}
      filters={segments}
      toolbar={
        <form method="get" action="/staf" aria-label="Filter staf" className={FILTER_FORM}>
          {cari && <input type="hidden" name="cari" value={cari} />}
          <FilterFields applied={[
            ...(keep.status ? [{ label: `Status: ${state[1]}`, clearHref: href({ ...keep, status: undefined }) }] : []),
            ...(cabang ? [{ label: `Cabang: ${cabang.name}`, clearHref: href({ ...keep, cabang: undefined }) }] : []),
          ]}>
            <div className="grid min-w-0 gap-1.5">
              <label htmlFor="status-staf" className={FIELD_LABEL}>Status</label>
              <FormSelect id="status-staf" name="status" defaultValue={state[0]}>
                {STAFF_STATES.map(([k, l]) => <option key={k} value={k}>{`${l} (${found.filter((s) => inState(s, k)).length})`}</option>)}
              </FormSelect>
            </div>
            {page.branches.length > 1 && (
              <div className="grid min-w-0 gap-1.5">
                <label htmlFor="cabang-staf" className={FIELD_LABEL}>Cabang</label>
                <FormSelect id="cabang-staf" name="cabang" defaultValue={cabang?.id ?? ""}>
                  <option value="">Semua cabang</option>
                  {page.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </FormSelect>
              </div>
            )}
          </FilterFields>
        </form>
      }
      state={page.staff.length === 0 ? { kind: "empty", message: "Belum ada staf.", art: <PersiapanScene /> }
        : staff.length === 0 ? {
          kind: "filtered-empty",
          message: `${cari ? `Tidak ada staf yang cocok dengan "${cari}"` : "Tidak ada staf untuk filter ini"}${others > 0 && state[0] === "aktif" ? `, tetapi ada ${others} yang sudah berhenti. Pilih "Sudah berhenti" di Filter.` : "."}`,
          clearHref: "/staf",
        } : { kind: "rows" }}
    >
      {/* E2-02: Admin Pusat role requests wait here for the Owner (role_request_decide). */}
      {page.roleRequests.length > 0 && (
        <section aria-labelledby="permintaan-peran" className="grid min-w-0 gap-2">
          <h2 id="permintaan-peran" className="m-0 text-base font-semibold text-foreground">Permintaan Peran ({page.roleRequests.length})</h2>
          <RowList label="Permintaan peran">
            {page.roleRequests.map((r) => (
              <WorkRow key={r.id} person name={r.staffName} detail={`Minta peran ${ROLE_LABEL[r.role] ?? r.role} · diajukan ${r.requestedByName} · ${fmt.format(r.at)}`}
                next={<DecideRoleRequest id={r.id} ctx={page.ctx} />} />
            ))}
          </RowList>
        </section>
      )}
      {list}
      <Pager text={at.text} pages={{ current: at.current, count: at.count, href: (n) => href({ ...keep, hal: n === 1 ? undefined : String(n) }) }} />
    </ListPage>
  );
}

export default function DaftarStaf({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title="Data Staf" state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
