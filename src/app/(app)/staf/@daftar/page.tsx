// The list of Staf & Undangan (UX-3, 19 §2.10), beside the open staff member from t4 (../layout.tsx): segments Staf · Undangan · Kredensial, plus
// Akses (Pengguna & Akses). Owner and Admin Pusat manage; manager and facility head view. Undangan has no record to open, so it fills the page.
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PersiapanScene } from "../../../../components/art/scenes";
import { besideTabs, ROLE_LABEL } from "../../../../components/shell/nav";
import { FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_LABEL } from "../../../../components/ui/form-styles";
import { PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { completeSet, credentialStatus, statusBadge } from "../../../../modules/org/licences/licences";
import { CLINICAL_ROLES, loadStaffPage } from "../../../../modules/org/staff/page-data";
import { CancelInvite, DecideRoleRequest, InviteSheet } from "../forms";
import { bracketRole, roleChoices } from "../roles";
import { matches, STATUS_FILTERS } from "../status-filter";

const SEGMENTS = [
  { key: "staf", label: "Semua staf" },
  { key: "undangan", label: "Undangan" },
  { key: "kredensial", label: "Kredensial" },
] as const;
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

  // Undangan is a tab of the menu's own tab bar for everyone who may open it, so no second row stands here.
  if (seg === "undangan" && page.canManage) {
    const badge = (i: (typeof page.invitations)[number]) => (
      <StatusBadge tone={i.state === "pending" ? "warning" : i.state === "accepted" ? "success" : "neutral"}>
        {i.state === "pending" ? "Menunggu" : i.state === "accepted" ? "Diterima" : i.state === "expired" ? "Kedaluwarsa" : "Dibatalkan"}
      </StatusBadge>
    );
    return (
      <ListPage
        as="section"
        title="Undangan"
        subtitle="Orang yang diundang bekerja di klinik ini dan apakah undangannya sudah diterima."
        actionSlot={<InviteSheet roles={inviteRoles} branches={page.branches} ctx={page.ctx} />}
        state={page.invitations.length === 0 ? { kind: "empty", message: "Belum ada undangan." } : { kind: "rows" }}
      >
        <RowList label="Undangan">
          {page.invitations.map((i) => (
            <WorkRow key={i.id} person name={i.name} badge={badge(i)}
              detail={`${i.email} · ${i.roles.map((r) => ROLE_LABEL[r]).join(", ")} · berlaku sampai ${fmt.format(i.expiresAt)}`}
              more={i.state === "pending" && <CancelInvite id={i.id} name={i.name} ctx={page.ctx} />} />
          ))}
        </RowList>
      </ListPage>
    );
  }

  if (seg === "kredensial") {
    const filter = STATUS_FILTERS.find((x) => x.key === q.status) ?? STATUS_FILTERS[0];
    const rows = page.clinical.map((s) => {
      const own = page.credentials.filter((c) => c.staffId === s.staffId);
      return { s, st: credentialStatus(own, page.today), complete: completeSet(own, page.today) };
    });
    const shown = rows.filter((r) => matches(filter.key, r));
    const rolesOf = (s: (typeof page.clinical)[number]) => s.roles.map((r) => ROLE_LABEL[r.role]).join(", ");
    return (
      <ListPage
        pane
        as="section"
        title="Kredensial"
        subtitle="Surat izin (STR dan SIP) staf klinis. Dicatat Owner atau Admin Pusat, diverifikasi Penanggung Jawab Klinik."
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
            { id: "nama", label: "Nama", cell: ({ s }) => <PersonCell name={s.name} role={bracketRole(s.roles)} href={`/staf/${s.staffId}#kredensial`} /> },
            { id: "peran", label: "Peran", cell: ({ s }) => rolesOf(s) },
            { id: "status", label: "Status kredensial", cell: ({ st }) => { const b = statusBadge(st); return <StatusBadge tone={b.tone}>{b.label}</StatusBadge>; } },
          ]}
          row={({ s, st }) => {
            const b = statusBadge(st);
            return <WorkRow key={s.staffId} person name={s.name} role={bracketRole(s.roles)} href={`/staf/${s.staffId}#kredensial`} detail={rolesOf(s)} badge={<StatusBadge tone={b.tone}>{b.label}</StatusBadge>} />;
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
  const noCredential = (s: (typeof page.staff)[number]) =>
    !s.active ? "Keanggotaan berakhir" : s.roles.some((r) => CLINICAL_ROLES.includes(r.role)) ? "Klinis di cabang lain" : "Bukan staf klinis";
  const branchesOf = (r: (typeof page.staff)[number]["roles"][number]) => r.branchIds.map((b) => branchName.get(b) ?? "cabang lain").join(", ");
  const roleText = (r: (typeof page.staff)[number]["roles"][number]) => `${ROLE_LABEL[r.role]}${r.branchIds.length ? ` (${branchesOf(r)})` : ""}`;
  const staff = page.staff.filter((s) => !cari || [s.name, ...s.roles.map((r) => ROLE_LABEL[r.role] ?? r.role)].join(" ").toLocaleLowerCase("id").includes(needle));
  const list = (
    <TableOrRows
      label="Daftar staf"
      rows={staff}
      rowKey={(s) => s.staffId}
      columns={[
        { id: "nama", label: "Nama", cell: (s) => <PersonCell name={s.name} role={bracketRole(s.roles)} href={`/staf/${s.staffId}`} /> },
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
        { id: "status", label: "Status", cell: (s) => <StatusBadge tone={s.active ? "success" : "neutral"}>{s.active ? "Aktif" : "Berakhir"}</StatusBadge> },
      ]}
      row={(s) => {
        const b = s.active ? credential(s.staffId) : null;
        return (
          <WorkRow key={s.staffId} person name={s.name} role={bracketRole(s.roles)} href={`/staf/${s.staffId}`} detail={s.roles.map(roleText).join(" · ") || "Tanpa peran"}
            badge={s.active ? b && b.tone !== "success" && <StatusBadge tone={b.tone}>{b.label}</StatusBadge> : <StatusBadge tone="neutral">Berakhir</StatusBadge>} />
        );
      }}
    />
  );
  return (
    <ListPage
      pane
      as="section"
      title="Data Staf"
      subtitle="Semua orang yang bekerja di klinik ini, dengan peran dan cabangnya."
      actionSlot={page.canManage && <InviteSheet roles={inviteRoles} branches={page.branches} ctx={page.ctx} />}
      search={{ name: "cari", label: "Cari nama atau peran", value: cari || undefined, action: "/staf" }}
      filters={segments}
      state={page.staff.length === 0 ? { kind: "empty", message: "Belum ada staf.", art: <PersiapanScene /> }
        : staff.length === 0 ? { kind: "filtered-empty", message: `Tidak ada staf yang cocok dengan "${cari}".`, clearHref: "/staf" } : { kind: "rows" }}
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
