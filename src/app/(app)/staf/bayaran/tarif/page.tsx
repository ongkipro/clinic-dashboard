// Uang Duduk (PF-2, 0500): what everybody gets per attended shift, from when, and what stood before. Owner and finance change it; the auditor reads it.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { ROLE_LABEL } from "../../../../../components/shell/nav";
import { pageOf, Pager, UntilTier } from "../../../../../components/templates/data-table";
import { PersonCell } from "../../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../../components/templates/rows";
import { ListPage } from "../../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import type { RatePerson } from "../../../../../modules/pay/pay";
import { day, rp } from "../../../komisi/labels";
import { bracketRole } from "../../roles";
import { loadRates } from "../data";
import { RateSheet } from "../forms";
import { BASIS, RATE_WRITERS, READERS } from "../labels";

export const metadata: Metadata = { title: "Uang Duduk" };
const HEAD = { title: "Uang Duduk", subtitle: "Bayaran tetap untuk setiap jadwal kerja yang dihadiri, per orang.", back: { label: "Rekap Bayaran", href: "/staf/bayaran" } };
const roleNames = (roles: readonly string[]) => roles.map((r) => ROLE_LABEL[r as Role] ?? r).join(", ");
const inBracket = (roles: readonly string[]) => bracketRole(roles.map((role) => ({ role: role as Role })));
const worth = (h: { amount: number }) => (h.amount === 0 ? "tidak ada" : rp(h.amount));

/** What starts later, and what stood before: never lost, so the owner sees who changed it. */
const history = (p: RatePerson, today: string) => {
  const later = p.history.filter((h) => h.from > today).at(-1);
  const [now, before] = p.history.filter((h) => h.from <= today);
  return [later && `Mulai ${day(later.from)} menjadi ${worth(later)}`, now && `Sejak ${day(now.from)}, diatur ${now.by}`, before && `sebelumnya ${worth(before)}`].filter(Boolean).join(" · ");
};

const PATH = "/staf/bayaran/tarif";
type Q = { cari?: string; tampil?: string; hal?: string };
const SIZE = 50;

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const r = await loadRates();
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind !== "ok") return <ListPage {...HEAD} as="section" state={{ kind: "permission", object: "uang duduk", roles: [...READERS] as Role[], role: r.kind === "forbidden" ? r.role : undefined }} />;
  const { d } = r;
  const write = RATE_WRITERS.has(d.role);
  const first = new Date(Date.parse(`${d.today}T00:00:00Z`) - 92 * 86_400_000).toISOString().slice(0, 10);
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const show = q.tampil === "diatur" || q.tampil === "belum" ? q.tampil : "";
  const found = d.people.filter((p) => [p.staff, roleNames(p.roles), ...p.branches].some((x) => x.toLowerCase().includes(cari.toLowerCase())));
  const kept = found.filter((p) => !show || p.amount > 0 === (show === "diatur")).sort((a, b) => Number(b.amount > 0) - Number(a.amount > 0));
  const page = pageOf(kept, q.hal, SIZE), people = page.rows;
  const href = (o: Q) => { const u = new URLSearchParams(Object.entries({ cari, tampil: show, ...o }).filter(([, v]) => v) as [string, string][]).toString(); return u ? `${PATH}?${u}` : PATH; };
  const tab = (tampil: string, label: string) => ({ label, href: href({ tampil, hal: "" }), active: show === tampil, count: found.filter((p) => !tampil || p.amount > 0 === (tampil === "diatur")).length });
  const edit = (p: RatePerson) => <RateSheet ctx={r.ctx} today={d.today} first={first} one={{ id: p.staff_id, name: p.staff, amount: p.amount, basis: p.basis }} />;
  return (
    <Announcer>
      <ListPage {...HEAD} as="section" noun="staf"
        search={{ name: "cari", label: "Cari nama, peran, atau cabang", value: cari, action: PATH, keep: show ? { tampil: show } : undefined }}
        sort={[tab("", "Semua"), tab("diatur", "Dapat uang duduk"), tab("belum", "Tanpa uang duduk")]} sortLabel="Uang duduk"
        state={kept.length > 0 ? { kind: "rows" } : { kind: "filtered-empty", message: "Tidak ada staf untuk filter ini.", clearHref: PATH }} actionSlot={write ? <RateSheet ctx={r.ctx} today={d.today} first={first} people={d.people.map((p) => ({ id: p.staff_id, name: p.staff, role: roleNames(p.roles) }))} /> : undefined}>
        <TableOrRows label="Uang duduk per orang" rows={people} rowKey={(p) => p.staff_id} columns={[
          { id: "staf", label: "Staf", cell: (p) => <PersonCell name={p.staff} staffId={p.staff_id} role={inBracket(p.roles)} detail={<><span>{[roleNames(p.roles), p.branches.join(", ")].filter(Boolean).join(" · ")}</span><UntilTier at="t4">{history(p, d.today)}</UntilTier></>} /> },
          { id: "nominal", label: "Per kehadiran", numeric: true, cell: (p) => (p.amount > 0 ? rp(p.amount) : "-") },
          { id: "komisi", label: "Bersama komisi", cell: (p) => (p.amount > 0 ? <span className={p.basis === "plus" ? "whitespace-nowrap" : undefined}>{BASIS[p.basis]}</span> : "-") },
          { id: "riwayat", label: "Riwayat", at: "t4", fill: true, cell: (p) => history(p, d.today) || "-" },
          ...(write ? [{ id: "aksi", label: "Aksi", numeric: true, cell: edit }] : []),
        ]} row={(p) => (
          <WorkRow key={p.staff_id} person staffId={p.staff_id} name={p.staff} role={inBracket(p.roles)} detail={[roleNames(p.roles), p.amount > 0 ? `${rp(p.amount)} per kehadiran, ${BASIS[p.basis].toLowerCase()}` : "tanpa uang duduk", history(p, d.today)].filter(Boolean).join(" · ")}>
            {write && edit(p)}
          </WorkRow>
        )} />
        {page.count > 1 && <Pager text={page.text} pages={{ current: page.current, count: page.count, href: (n) => href({ hal: n > 1 ? String(n) : "" }) }} />}
      </ListPage>
      <Announcement />
    </Announcer>
  );
}

export default function UangDudukPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage {...HEAD} as="section" state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
