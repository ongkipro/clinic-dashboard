// One section of Pengaturan (19 §2.17, PR-38), as Volum's settings page: the column of sections, then cards with name and help at the left,
// value and Ubah at the right. Only the SET rows the acting role may change or draft, one row each;
// after a change also its date and history. The bounds, the default with its source and Kembalikan ke default are in the form Ubah
// opens; a draft shows "Menunggu persetujuan {peran}". Rows whose data another page owns are one link each. The words are in wording.ts.
import type { RenderedContext } from "../../../modules/org/context/context";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { BranchSelect } from "../../../components/shell/branch-select";
import { FormRow, FormSection } from "../../../components/templates/form-page";
import { PageTitle } from "../../../components/templates/templates";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { LinkTabs } from "../../../components/ui/link-tabs";
import { NotActive } from "../../../components/ui/not-active";
import { StatusBadge } from "../../../components/ui/status-badge";
import { digestSending, whatsappSending } from "../../../lib/sending";
import type { Row } from "../../../modules/settings/settings";
import { formatValue, type Spec, type Value } from "../../../modules/settings/spec";
import { triageHint } from "../keluhan/labels";
import { loadGroup } from "./data";
import { SettingEditor, TaxProfileForm, WithdrawDraft } from "./editor";
import { PengaturanFrame, PengaturanRefused } from "./frame";
import { TaxReview } from "./tax-review";
import { noteOf, plain, splitNote } from "./wording";

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const when = (d: Date) => `${fmt.format(d)} WIB`;
// Where a default comes from, in plain words (spec / decision / research ids stay in the registry, never on screen).
const SOURCE = { research: "Berasal dari riset praktik klinik", decision: "Ditetapkan sebagai bawaan aplikasi", tenant: "Nilainya ditentukan klinik" } as const;
const APPROVER = { owner: "Owner", facility_head: "Penanggung Jawab Klinik" } as const;

// Value rows shown although nothing reads them yet (audit F2-03). The editor stays (a value may be set ahead of the wiring) but the
// row and the editor say plainly that it has no effect yet. A row whose feature does not exist yet is hidden (registry `hidden`, DEC-138);
// SET-41 holds `mundur` until back-dated invoices exist (registry `held`, DEC-145 (2)). SET-16 holds their unread
// field the same way (RULES-BUILD P01).
// SET-37: nothing calls runDigest (lib/sending.ts, DEC-124).
const NOT_ENFORCED: Record<string, string> = {
  ...(digestSending() ? {} : { "SET-37": "Nilai ini disimpan, tetapi ringkasan otomatis belum aktif. Belum ada ringkasan yang dikirim." }),
};

// Settings of messages to patients: while WhatsApp does not send (lib/sending.ts), their page says so, as Otomasi does.
const MESSAGES = new Set(["SET-18", "SET-19"]);

// What the current value means, when the value alone does not say it.
function explain(key: string, v: Value, clinic: string): string | null {
  const o = (v ?? {}) as Record<string, Value>;
  if (key === "SET-1" && o.nama == null && clinic) return `Dipakai sekarang: ${clinic}.`;
  if (key === "SET-31" && typeof o.merah === "number" && typeof o.kuning === "number" && typeof o.hijau === "number") {
    const t = { merah: o.merah, kuning: o.kuning, hijau: o.hijau };
    return (["merah", "kuning", "hijau"] as const).map((k) => `${k[0].toUpperCase()}${k.slice(1)}: ${triageHint(k, t)}`).join(" ");
  }
  // queue_ticket numbers are prefix-NNN (0064_queue.sql); only the counter prefix is read today.
  if (key === "SET-40" && typeof o.prefiks_loket === "string") return `Contoh nomor di loket: ${o.prefiks_loket}-008.`;
  // digest_opt_in: with ringkasan off nothing is sent, whoever is listed (the two lines read as unrelated).
  if (key === "SET-37" && o.ringkasan == null) return "Ringkasan harian nonaktif: tidak ada yang dikirim, termasuk ke penerima di atas.";
  return null;
}
// Cross-links from a value row to where it is used or related, shown only to roles that page admits
// (antrean/data.ts BOARD; otomasi/data.ts PAGE_ROLES; the Uang group's changers and drafters).
const LINKS: Record<string, { href: string; label: string; roles: readonly string[] }> = {
  "SET-1": { href: "/situs", label: "Unggah logo di Situs Klinik", roles: ["owner", "admin_pusat"] },
  "SET-40": { href: "/antrean", label: "Buka Antrean", roles: ["owner", "admin_pusat", "manager", "fo_cashier"] },
  "SET-18": { href: "/otomasi", label: "Lihat juga di Otomasi", roles: ["owner", "admin_pusat", "marketing", "facility_head", "manager", "central_cs"] },
  "SET-19": { href: "/otomasi", label: "Lihat juga di Otomasi", roles: ["owner", "admin_pusat", "marketing", "facility_head", "manager", "central_cs"] },
  "SET-17": { href: "/pengaturan/uang", label: "DP booking diaktifkan di Pengaturan Uang & Kasir", roles: ["owner", "admin_pusat"] },
  "SET-10": { href: "/layanan", label: "Nilai DP per layanan diatur di Master Layanan", roles: ["owner", "admin_pusat"] },
  "SET-10.syarat": { href: "/pengaturan/syarat-dp", label: "Syarat DP yang dibaca pasien", roles: ["owner"] },
  "SET-4": { href: "/layanan", label: "Durasi per layanan diatur di Master Layanan", roles: ["owner", "admin_pusat"] },
};

const LINK = "inline-flex min-h-[var(--target)] items-center justify-self-start text-sm font-medium text-primary hover:underline";
// The same two columns as FormRow, with a heading: the name of a setting is what a screen reader jumps to.
const ROW = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 @min-[36rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] @min-[36rem]:gap-x-6";
const MUTED = "m-0 text-xs leading-normal text-muted-foreground [overflow-wrap:anywhere]";

function Name({ id, title, note, badge, children }: { id: string; title: string; note?: string | null; badge?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-1">
      <h3 id={`${id}-t`} className="m-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{title}</h3>
      {badge}
      {note && <p className={MUTED}>{note}</p>}
      {children}
    </div>
  );
}

// The clinic's colour beside its code. An SVG fill, so no inline style is needed.
function Shown({ spec, value }: { spec: Spec; value: Value }) {
  if (spec.t !== "accent" || typeof value !== "string") return <>{formatValue(spec, value)}</>;
  return (
    <span className="inline-flex items-center gap-1.5 align-bottom">
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0"><rect width="16" height="16" rx="4" fill={value} /></svg>
      {value}
    </span>
  );
}

// An object value reads as one line per field; a single field is already named by the row.
function ValueLines({ spec, value }: { spec: Spec; value: Value }) {
  if (spec.t === "obj" && value && typeof value === "object" && !Array.isArray(value)) {
    const of = (k: string) => (value as Record<string, Value>)[k] ?? null;
    if (spec.f.length === 1) return <p className="m-0 font-medium [overflow-wrap:anywhere]"><Shown spec={spec.f[0].s} value={of(spec.f[0].k)} /></p>;
    return (
      <ul className="m-0 grid list-none gap-1 p-0">
        {spec.f.map((f) => (
          <li key={f.k} className="[overflow-wrap:anywhere]">
            <span className="text-muted-foreground">{f.l}: </span>
            <span className="font-medium"><Shown spec={f.s} value={of(f.k)} /></span>
          </li>
        ))}
      </ul>
    );
  }
  return <p className="m-0 font-medium [overflow-wrap:anywhere]"><Shown spec={spec} value={value} /></p>;
}

function SettingRow({ row, branchId, group, ctx, clinic }: { row: Row; branchId: string | null; group: string; ctx: RenderedContext; clinic: string }) {
  const d = plain(row.def);
  if (d.kind !== "value") return null;
  const id = d.key.replace(".", "-");
  const notice = NOT_ENFORCED[d.key];
  const link = LINKS[d.key];
  const meaning = explain(d.key, row.current, clinic);
  const value = (
    <>
      <ValueLines spec={d.spec} value={row.current} />
      {meaning && !notice && <p className={MUTED}>{meaning}</p>}
      {notice && <p className="m-0 text-xs text-[var(--warning)] [overflow-wrap:anywhere]">{notice}</p>}
      {row.inForce && <p className={MUTED}>Berlaku sejak {when(row.inForce.effectiveFrom)}</p>}
      {!row.inForce && branchId && d.scope === "branch" && <p className={MUTED}>Mengikuti nilai Semua Cabang.</p>}
      {row.scheduled && (
        <p className="m-0"><StatusBadge tone="neutral">Terjadwal</StatusBadge> {formatValue(d.spec, row.scheduled.value)} mulai {when(row.scheduled.effectiveFrom)}</p>
      )}
      {row.draft && (
        <div className="grid gap-1">
          <p className="m-0">
            <StatusBadge tone="warning">{`Menunggu persetujuan ${APPROVER[(d.drafts.find((x) => x.by === row.draft!.changedAs)?.approver ?? "owner")]}`}</StatusBadge>{" "}
            {formatValue(d.spec, row.draft.value)} · diusulkan {row.draft.changedName}, berlaku {row.draft.effectiveFrom > new Date() ? `mulai ${when(row.draft.effectiveFrom)}` : "saat disetujui"}
          </p>
          {row.access.mode === "draft" && row.draft.approvalId && <WithdrawDraft approvalId={row.draft.approvalId} group={group} ctx={ctx} />}
          {d.drafts.some((x) => x.approver === row.role) && row.draft.approvalId && (
            <Link href={`/persetujuan/${row.draft.approvalId}`} className={LINK}>Buka di Persetujuan</Link>
          )}
        </div>
      )}
      {row.history.length > 0 && (
        <Disclosure summary="Riwayat" count={row.history.length}>
          <ol className="m-0 mt-1 grid list-none gap-0 p-0">
            {row.history.map((v) => (
              <li key={v.id} className="grid gap-0.5 border-b border-[var(--separator)] py-2 last:border-b-0 [border-bottom-width:0.5px]">
                <span className="[overflow-wrap:anywhere]">
                  {v.previous !== undefined && <span className="text-muted-foreground">{formatValue(d.spec, v.previous)} → </span>}
                  <span className="font-semibold">{formatValue(d.spec, v.value)}</span>
                  {v.restoredDefault && " · kembali ke bawaan"}
                  {v.state !== "active" && ` · ${{ draft: "usulan", rejected: "ditolak", cancelled: "ditarik", superseded: "digantikan sebelum berlaku" }[v.state]}`}
                </span>
                <span className={MUTED}>
                  {v.state === "active" ? `berlaku ${when(v.effectiveFrom)}` : `diajukan ${when(v.createdAt)}`} · {v.changedName} sebagai {ROLE_LABEL[v.changedAs] ?? v.changedAs} · {v.reason}
                  {v.decidedAt && v.state !== "superseded" && v.approvalId ? ` · diputuskan ${when(v.decidedAt)}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </Disclosure>
      )}
    </>
  );
  const edits = !row.draft && row.access.mode !== "decide";
  const note = splitNote(d.key);
  return (
    // data-setting keeps the SET key for tests and support without printing spec codes to the clinic (R4 pattern).
    <section aria-labelledby={`${id}-t`} data-setting={d.key} className={ROW}>
      <Name id={id} title={d.label} note={edits ? note.short : noteOf(d.key)} badge={notice && <StatusBadge tone="warning">Belum berlaku</StatusBadge>}>
        {[link, LINKS[`${d.key}.syarat`]].map((l) => l?.roles.includes(row.role) && <Link key={l.href} href={l.href} className={LINK}>{l.label}</Link>)}
      </Name>
      {!edits ? <div className="grid min-w-0 content-start gap-1 text-sm">{value}</div> : (
        <SettingEditor
          key={branchId ?? "semua"}
          settingKey={d.key}
          label={d.label}
          more={note.rest}
          spec={d.spec}
          value={row.current}
          branchId={d.scope === "branch" ? branchId : null}
          draftMode={row.access.mode === "draft" ? APPROVER[row.access.approver] : null}
          isDefault={row.isDefault}
          first={row.isDefault && row.history.length === 0}
          defaultText={formatValue(d.spec, d.default)}
          source={SOURCE[d.source.kind]}
          ctx={ctx}
          notice={notice ?? null}
        >
          {value}
        </SettingEditor>
      )}
    </section>
  );
}

// The page title and its line stand still while a section loads; the section's own name is the title of its first card.
export function SettingsMain({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Pengaturan" subtitle="Cara kerja klinik, cabang dan aplikasi. Setiap perubahan tercatat." />
      {children}
    </main>
  );
}

const LONG = 6; // rows of a card that stand in two columns on a wide page
const BESIDE = new Set(["halaman-lain", "informasi"]);
type CardSpec = { id: string; title: string; note?: string; action?: React.ReactNode; rows: React.ReactNode };

export async function SettingsGroup({ slug, cabang }: { slug: string; cabang?: string }) {
  const p = await loadGroup(slug, cabang);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "not-found") notFound();
  if (p.kind === "forbidden") return <PengaturanRefused object="pengaturan ini" page={`/pengaturan/${slug}`} role={p.role} />;
  const values = p.rows.filter((r) => r.def.kind === "value");
  const perBranch = values.filter((r) => r.def.scope === "branch");
  const clinicWide = values.filter((r) => r.def.scope === "tenant");
  // SET-39 is changed here (Profil Pajak, owner only) although its data belongs to the tax module; the other ref rows link to their page.
  const refs = p.rows.filter((r) => r.def.kind === "ref").map((r) => ({ def: plain(r.def), live: p.live[r.def.key] }));
  const tax = refs.find((r) => r.def.key === "SET-39");
  const elsewhere = refs.flatMap(({ def, live }) => (def.kind === "ref" && def.href && def.key !== "SET-39" ? [{ def, live, href: def.href }] : []));
  const fixed = refs.filter(({ def }) => def.kind === "ref" && !def.href); // no page changes it (SET-28, SET-33; DEC-138 (2))
  const path = `/pengaturan/${p.group.slug}`;
  const rows = (list: Row[], branchId: string | null) => list.map((r) => <SettingRow key={r.def.key} row={r} branchId={branchId} group={p.group.slug} ctx={p.ctx} clinic={p.clinic} />);
  const cards: CardSpec[] = [];
  // The settings kept per branch come first, with the one branch picker they need: choosing a branch keeps them in view.
  if (perBranch.length > 0) {
    cards.push(p.tenantWide ? {
      id: "per-cabang",
      title: "Berbeda per cabang",
      note: p.branch ? `Nilai untuk ${p.branch.name}.` : "Cabang yang belum punya nilai sendiri memakai nilai Semua Cabang.",
      action: p.branches.length === 1 ? (
        // One branch: BranchSelect would hide, and a value of the branch's own would be out of reach.
        <LinkTabs label="Nilai cabang" ariaCurrent="true" items={[{ id: "", name: "Semua Cabang" }, ...p.branches].map((b) => ({ label: b.name, href: b.id ? `${path}?cabang=${b.id}` : path, active: (p.branch?.id ?? "") === b.id }))} />
      ) : <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch?.id ?? ""} path={path} all />,
      rows: rows(perBranch, p.branch?.id ?? null),
    } : { id: "per-cabang", title: `Untuk ${p.branch?.name ?? "cabang aktif"}`, rows: rows(perBranch, p.branch?.id ?? null) });
  }
  if (clinicWide.length > 0) cards.push({ id: "semua-cabang", title: "Berlaku di semua cabang", rows: rows(clinicWide, null) });
  if (tax) {
    const value = <p className="m-0 font-medium [overflow-wrap:anywhere]">{tax.live ?? "Belum dapat dibaca"}</p>;
    cards.push({
      id: "pajak",
      title: "Berlaku di semua cabang",
      rows: (
        <section aria-labelledby="SET-39-t" data-setting="SET-39" className={ROW}>
          <Name id="SET-39" title={tax.def.label} note={noteOf("SET-39")}>
            {tax.def.kind === "ref" && tax.def.href && <Link href={tax.def.href} className={LINK}>Buka {tax.def.owner}</Link>}
          </Name>
          {p.tax?.can_change
            ? <TaxProfileForm isPkp={p.tax.is_pkp} from={p.tax.pkp_effective_from} npwp={p.tax.npwp} address={p.tax.tax_address} ctx={p.ctx} review={<TaxReview items={p.exempt} />}>{value}{p.tax.is_pkp && <TaxReview items={p.exempt} />}</TaxProfileForm>
            : <div className="min-w-0 text-sm">{value}</div>}
        </section>
      ),
    });
  }
  if (elsewhere.length > 0) {
    cards.push({
      id: "halaman-lain",
      title: "Diatur di halaman lain",
      rows: elsewhere.map(({ def, live, href }) => (
        <FormRow key={def.key} label={def.label} help={noteOf(def.key)}>
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <p className="m-0 min-w-0 flex-[1_1_10rem] text-sm font-medium [overflow-wrap:anywhere] empty:hidden">{live}</p>
            <Button asChild variant="outline" size="sm" className="ml-auto"><Link href={href} className="no-underline" aria-label={`Buka ${def.label}`}>Buka</Link></Button>
          </div>
        </FormRow>
      )),
    });
  }
  if (fixed.length > 0) {
    cards.push({
      id: "informasi",
      title: "Hanya informasi",
      rows: fixed.map(({ def, live }) => <FormRow key={def.key} label={def.label} help={live && noteOf(def.key)}><p className="m-0 text-sm [overflow-wrap:anywhere]">{live ?? noteOf(def.key)}</p></FormRow>),
    });
  }
  // The first card carries the section's name, as Volum's; what its rows apply to moves to the line under it.
  const card = (c: CardSpec) => {
    const first = c === cards[0];
    return <FormSection key={c.id} title={first ? p.group.label : c.title} description={first ? [`${c.title}.`, c.note].filter(Boolean).join(" ") : c.note} action={c.action} split={Array.isArray(c.rows) && c.rows.length >= LONG}>{c.rows}</FormSection>;
  };
  // On a wide page the cards that only lead elsewhere or inform stand beside the values; a group of values alone puts its cards in pairs.
  const main = cards.filter((c) => !BESIDE.has(c.id));
  const beside = main.length > 0 ? cards.filter((c) => BESIDE.has(c.id)) : [];
  const shown = main.length > 0 ? main : cards;
  return (
    <PengaturanFrame role={p.role} active={`set-${p.group.slug}`} side={beside.length > 0 ? beside.map(card) : undefined} body={shown.length > 1 || shown.some((c) => Array.isArray(c.rows) && c.rows.length >= LONG) ? "pair" : undefined}>
      {p.rows.some((r) => MESSAGES.has(r.def.key)) && !whatsappSending() && <NotActive>WhatsApp belum mengirim pesan. Pengaturan pesan tersimpan, tetapi pesannya belum sampai ke pasien.</NotActive>}
      {shown.map(card)}
    </PengaturanFrame>
  );
}
