// Aturan Komisi (UX-16, 19:155, PR-23; T-087): rules by contribution type with their versions (draft, in force, replaced); finance or the
// owner prepares a draft, only the owner puts it in force (the previous version ends; sales before keep it); a read-only simulator.
// Readers: owner, finance, manager, auditor (DEC-099). The value of a sale is the version in force at the invoice's issue.
import { Calculator, Plus } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { ListPage, RowList } from "../../../../components/templates/templates";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import type { Rule, RuleVersion } from "../../../../modules/commission/commission";
import { CATEGORY_LABEL } from "../../../../modules/catalog/service/labels";
import { CautionList } from "../caution-list";
import { RULE_READERS, loadRules, siblings } from "../data";
import { DecideVersionForm, EndRuleForm, NewVersionForm } from "../forms";
import { day, ROLE, TYPE, value, VERSION } from "../labels";

export const metadata: Metadata = { title: "Aturan Komisi" };
const TITLE = "Aturan Komisi";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

// the version in force today (the database clock); one put in force for a later date is scheduled, also when a later one follows it
const wib = (at?: string) => (at ? new Date(at) : new Date()).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const planned = (v: RuleVersion) => !v.in_force && (v.state === "active" || v.state === "superseded" && !v.ended && !!v.ended_at && v.ended_at > v.effective_from);
const badge = (v: RuleVersion): [string, StatusTone] => v.in_force ? ["Berlaku", "success"] : planned(v) ? ["Terjadwal", "neutral"] : VERSION[v.state];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadRules();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "aturan komisi", page: "/komisi/aturan", roles: [...RULE_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "error", message: "Aturan komisi belum bisa dimuat.", retryHref: "/komisi/aturan" }} />;
  const l = d.d;
  const type = typeof sp.jenis === "string" && Object.hasOwn(TYPE, sp.jenis) ? sp.jenis : null;
  const rules = type ? l.rules.filter((r) => r.contribution_type === type) : l.rules;
  const chips = [{ label: "Semua", href: "/komisi/aturan", active: !type, count: l.rules.length },
    ...Object.entries(TYPE).map(([k, label]) => ({ label, href: `/komisi/aturan?jenis=${k}`, active: type === k, count: l.rules.filter((r) => r.contribution_type === k).length }))];
  const drafts = l.rules.flatMap((r) => r.versions.filter((v) => v.state === "draft")).length;
  // The value in force stands once, at the top of its card; every other line names its own value.
  const versions = (r: Rule, list: RuleVersion[], label: string) => (
    <ol aria-label={label} className="m-0 grid min-w-0 list-none divide-y divide-border border-t border-border p-0">
      {list.map((v) => (
        <li key={v.id} className="grid min-w-0 gap-2 py-3 last:pb-0">
          {/* Wraps (HYG-AUDIT-70): with 200 % text the badge drops under the line instead of squeezing it. */}
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="grid min-w-0 flex-[1_1_9rem] gap-0.5">
              <span className="text-sm tabular-nums">{v.in_force ? `Mulai ${day(v.effective_from)}` : `${value(v)} · mulai ${day(v.effective_from)}`}</span>
              {v.prepared_by && <p className={muted}>{`Disiapkan ${v.prepared_by}${v.ended_at && v.state === "superseded" ? ` · ${v.ended_at <= v.effective_from ? "dibatalkan sebelum berlaku" : `${v.ended ? "berakhir" : "berlaku sampai"} ${day(v.ended_at)}`}` : ""}`}</p>}
              {v.state === "draft" && !l.can_activate && <p className={muted}>Menunggu Owner memberlakukan.</p>}
              {/* commission_rule_decide moves the start: sales already made keep the value they had */}
              {v.state === "draft" && wib(v.effective_from) < wib() && <p className={muted}>Tanggal mulainya sudah lewat. Nilai ini mulai pada hari diberlakukan.</p>}
            </div>
            <StatusBadge tone={badge(v)[1]}>{badge(v)[0]}</StatusBadge>
            {v.state === "draft" && l.can_activate && <DecideVersionForm ctx={d.ctx} version={v.id} label={`${r.name} ${value(v)}`} />}
            {(planned(v) || v.in_force) && l.can_activate && <EndRuleForm ctx={d.ctx} version={v.id} name={r.name} scheduled={v.in_force ? null : day(v.effective_from)} />}
          </div>
        </li>
      ))}
    </ol>
  );
  return (
    <ListPage noun="aturan" as="section" title={TITLE} subtitle="Komisi staf dari sebuah penjualan, menurut nilai saat tagihan terbit." tabs={siblings(l.role, "aturan-komisi")}
      sort={l.rules.length > 0 ? chips : undefined} sortLabel="Jenis aturan"
      state={rules.length > 0 ? { kind: "rows" }
        : l.rules.length > 0 ? { kind: "filtered-empty", message: "Belum ada aturan untuk jenis ini.", clearHref: "/komisi/aturan" }
        : { kind: "blocked", reason: "Belum ada aturan komisi, jadi belum ada komisi yang dihitung", unblock: l.can_prepare ? "Siapkan aturan, lalu Owner memberlakukannya" : "Keuangan atau Owner menyiapkan aturan" }}
      primaryAction={l.can_prepare ? { label: "Siapkan Aturan", href: "/komisi/aturan/baru", icon: <Plus aria-hidden="true" /> } : undefined}
      secondary={l.staff.length > 0 && d.items.length > 0 ? [{ label: "Simulasi", href: "/komisi/aturan/simulasi", icon: <Calculator aria-hidden="true" /> }] : undefined}
      toolbar={<>
        {sp.tersimpan === "1" && <SuccessNotice message={l.can_activate ? "Draf aturan disimpan. Tekan Berlakukan bila sudah benar." : "Draf aturan disimpan. Owner memberlakukannya."} />}
        {sp.diberlakukan === "1" && <SuccessNotice message="Nilai diberlakukan. Penjualan sebelum tanggal mulainya tetap memakai nilai lama." />}
        {sp.diakhiri === "1" && <SuccessNotice message="Aturan dihentikan. Komisi yang sudah tercatat tidak berubah." />}
        {sp.dibatalkan === "1" && <SuccessNotice message="Draf dibatalkan." />}
        {!l.can_prepare && <p className={muted}>Mode baca: peran ini melihat aturan tanpa mengubahnya.</p>}
        {l.can_activate && drafts > 0 && <p role="status" className="m-0 text-sm font-medium text-warning">{`${drafts} draf menunggu Anda berlakukan.`}</p>}
      </>}>
      <RowList label="Aturan Komisi">
        {rules.map((r) => {
          const live = r.versions.find((v) => v.in_force);
          const past = r.versions.filter((v) => !v.in_force && !planned(v) && (v.state === "superseded" || v.state === "cancelled"));
          const scope = [TYPE[r.contribution_type], r.staff ? `Khusus ${r.staff.name}` : r.role ? `Peran ${ROLE[r.role] ?? r.role}` : "Semua peran",
            r.item ? `Item ${r.item.code}` : r.category ? `Kategori ${CATEGORY_LABEL[r.category] ?? r.category}` : "Semua item", r.priority !== 0 && `Prioritas ${r.priority}`].filter(Boolean).join(" · ");
          return (
            <li key={r.id} className="grid min-w-0 gap-3 px-[16px] py-4">
              {/* The value stays trailing at 390 px; with 200 % text it drops under the name instead of breaking its words. */}
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="grid min-w-0 flex-[1_1_9rem] gap-0.5">
                  {/* The h2 keeps "name · type" for its accessible name and the existing checks; the type also leads the meta line. */}
                  <h2 className="m-0 min-w-0 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{r.name}<span className="sr-only">{` · ${TYPE[r.contribution_type]}`}</span></h2>
                  <p className={muted}>{scope}</p>
                </div>
                <p className={live ? "m-0 text-right text-lg font-bold tabular-nums" : "m-0 text-right text-sm text-muted-foreground"}>{live ? value(live) : r.versions.length > past.length ? "Belum berlaku" : "Sudah dihentikan"}</p>
                {/* Keyed by the decided values: once a draft is put in force or cancelled, "Draf nilai baru disimpan." no longer stands here. */}
                {l.can_prepare && <NewVersionForm key={r.versions.filter((v) => v.state !== "draft").length} ctx={d.ctx} rule={r.id} name={r.name} type={r.contribution_type} first={live?.kind} />}
              </div>
              {/* a waiting draft is what the owner decides next, so its form counts before the value in force */}
              <CautionList rule={{ type: r.contribution_type, kind: (r.versions.find((v) => v.state === "draft") ?? live)?.kind ?? null, role: r.role, staffId: r.staff?.id, itemId: r.item?.id }} lists={d.lists} />
              {versions(r, r.versions.filter((v) => !past.includes(v)), `Nilai ${r.name}`)}
              {past.length > 0 && <Disclosure summary="Riwayat nilai" count={past.length}>{versions(r, past, `Riwayat nilai ${r.name}`)}</Disclosure>}
            </li>
          );
        })}
      </RowList>
      {rules.length > 0 && <p className={muted}>Aturan khusus staf menggantikan aturan peran. Aturan item lebih kuat dari aturan kategori.</p>}
    </ListPage>
  );
}

export default function AturanKomisiPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
