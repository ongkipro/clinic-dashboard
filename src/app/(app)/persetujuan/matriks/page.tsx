// Matriks Persetujuan (19:210, UX-26 ▸ Matriks; HYG-NAV-1): read-only view of who approves each approval type and the setting values in
// force that tune it (setting_value_at, tenant-bound). Owner and Admin Pusat (nav "O AP"); every other role gets the permission state.
// Changes happen in Pengaturan (Owner; Admin Pusat drafts), never here.
import type { Metadata } from "next";
import { SlidersHorizontal } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { SETTING_BY_KEY } from "../../../../modules/settings/registry";
import { settingValues } from "../../../../modules/settings/settings";
import { formatValue, type Value } from "../../../../modules/settings/spec";
import { plain } from "../../pengaturan/wording";
import { FIXED_RULES, matrix, type MatrixRow, TYPE_FIELDS } from "./model";

export const metadata: Metadata = { title: "Matriks Persetujuan" };
const TITLE = "Matriks Persetujuan";
const READERS = ["owner", "admin_pusat"];

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind !== "ok" || !READERS.includes(rc.active.context.actingRole)) return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "matriks persetujuan", page: "/persetujuan/matriks", role: rc.kind === "ok" ? rc.active.context.actingRole : undefined }} />;
  const rows = matrix();
  const keys = [...new Set(rows.map((r) => r.setting).filter((k): k is string => !!k))];
  const inForce = await withTenantContext(await appPool(), rc.active.context, (db) => settingValues(db, keys.map((key) => ({ key }))));
  const values: Record<string, Value> = Object.fromEntries(keys.map((k, i) => [k, inForce[i]]));
  // The words of the Pengaturan page, never its code: "Selisih kas yang perlu diteruskan ke Owner: Rp50.000"; for SET-43 only the
  // sub-fields that tune the row.
  const shown = (type: string, k: string) => {
    const row = SETTING_BY_KEY.get(k);
    const def = row && plain(row);
    if (!def || def.kind !== "value") return "";
    const v = values[k] ?? null;
    const lead = type === "transfer_loss" ? "Batasnya sama dengan pemusnahan stok. " : ""; // the shared fields name the disposal
    const only = TYPE_FIELDS[type];
    if (only && def.spec.t === "obj" && v && typeof v === "object" && !Array.isArray(v)) {
      return lead + def.spec.f.filter((f) => only.includes(f.k)).map((f) => `${f.l}: ${formatValue(f.s, (v as Record<string, Value>)[f.k] ?? null)}`).join(" · ");
    }
    return `${def.label}: ${formatValue(def.spec, v)}`;
  };
  // Who decides follows the setting in force where the setting chooses it (SET-11 refund, SET-43 void), as piutang/data.ts does.
  const approvers = (type: string, fallback: string) => {
    if (type === "refund_exception") return values["SET-11"] === "owner_manager" ? "Owner, Manajer" : "Owner";
    if (type === "invoice_void") {
      const v = values["SET-43"] as Record<string, Value> | null;
      return v?.void === "owner" ? "Owner" : "Owner, Manajer (hanya di hari yang sama)";
    }
    if (type === "setting_change_fh") return "Penanggung Jawab Klinik (Owner hanya bila tidak ada yang lain)";
    return fallback;
  };
  const columns: [DataColumn<MatrixRow>, ...DataColumn<MatrixRow>[]] = [
    { id: "jenis", label: "Jenis permintaan", cell: (r) => <ItemCell name={r.label} /> },
    { id: "penyetuju", label: "Penyetuju", cell: (r) => approvers(r.type, r.approvers) },
    { id: "pengaturan", label: "Pengaturan berlaku", cell: (r) => (r.setting ? shown(r.type, r.setting) : "Tidak ada batas khusus"), off: (r) => !r.setting },
  ];
  return (
    <ListPage noun="jenis permintaan" as="section" title={TITLE} back={{ label: "Pengaturan", href: "/pengaturan" }} subtitle="Siapa yang menyetujui tiap jenis permintaan. Hanya untuk dilihat." state={{ kind: "rows" }}
      secondary={[{ label: "Ubah di Pengaturan", href: "/pengaturan/uang", icon: <SlidersHorizontal /> }]}
      side={{ below: true, content: (
        <FormSection title="Aturan tetap" description="Berlaku selalu dan tidak dapat diubah." stacked>
          <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">{FIXED_RULES.map((t) => <li key={t}>{t}</li>)}</ul>
        </FormSection>
      ) }}>
      <TableOrRows
        label="Siapa menyetujui apa"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.type}
        row={(r) => (
          <li key={r.type} className="grid min-w-0 gap-0.5 px-[16px] py-3 text-sm [overflow-wrap:anywhere]">
            <span className="font-medium text-foreground">{r.label}</span>
            <span>{approvers(r.type, r.approvers)}</span>
            {r.setting && <span className="text-xs text-muted-foreground">{shown(r.type, r.setting)}</span>}
          </li>
        )}
      />
    </ListPage>
  );
}

export default function MatriksPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} label="Memuat matriks" />}><Body /></Suspense>
    </main>
  );
}
