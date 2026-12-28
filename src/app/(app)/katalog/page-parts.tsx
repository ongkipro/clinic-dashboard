// Page parts of Katalog, Master Layanan and Harga Cabang (server): facts, a record's icon and version history, the refused page and the missing item.
import type { ReactNode } from "react";
import { FlaskConical, Layers, Package, Sparkles } from "lucide-react";
import { PintuKhususScene, TersesatScene } from "../../../components/art/scenes";
import { ListPage } from "../../../components/templates/templates";
import { PermissionState, type Refusal } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { rupiah, STATE_LABEL } from "./labels";

/** Label and value. In a narrow box (a side card, a phone) the label is left and a short value right on one line, as in Volum; a value that
 *  does not fit beside its label stands under it. From 24rem two columns. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <div className="@container min-w-0">
      <dl className="m-0 grid min-w-0 grid-cols-1 gap-x-4 gap-y-2 @[24rem]:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex min-w-0 flex-wrap justify-between gap-x-4 @[24rem]:contents">
            <dt className="text-[var(--label-2)]">{k}</dt>
            <dd className="m-0 min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The icon in the head of an item's page. */
export const KIND_ICON: Record<string, ReactNode> = { service: <Sparkles />, product: <Package />, package: <Layers />, material: <FlaskConical /> };

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const at = (d: Date) => `${fmt.format(d)}\u00a0WIB`;
/** Riwayat versi of an item or a service; `minutes` adds a service's duration. */
export function VersionList<V extends { id: string; version: number; state: string; createdAt: Date; decidedAt: Date | null; normalPrice: number; reason: string }>({ versions, minutes, priced = true }: {
  priced?: boolean; // false: a material, which is not sold
  versions: readonly V[]; minutes?: (v: V) => number;
}) {
  return (
    <ol className="m-0 grid list-none divide-y divide-border p-0" aria-label="Versi">
      {versions.map((v) => (
        <li key={v.id} className="grid min-w-0 content-start gap-1 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">Versi {v.version}</span>
            <StatusBadge tone={v.state === "active" ? "success" : v.state === "pending_review" ? "warning" : "neutral"}>{STATE_LABEL[v.state] ?? v.state}</StatusBadge>
          </div>
          <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {[at(v.createdAt), priced && rupiah(v.normalPrice), minutes && `${minutes(v)} menit`, v.reason, v.decidedAt && `diputuskan ${at(v.decidedAt)}`].filter(Boolean).join(" · ")}
          </p>
        </li>
      ))}
    </ol>
  );
}

/** A refusal before the page's own frame. `page` where the menu's roles are the page's roles; an edit page names its own (`roles`). */
export function RefusedPage({ title, ...refusal }: { title: string } & Refusal) {
  return (
    <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PermissionState title={title} {...refusal} art={<PintuKhususScene />} />
    </main>
  );
}

export function MissingPage({ title, back }: { title: string; back: { label: string; href: string } }) {
  return (
    <ListPage title={title} state={{ kind: "empty", message: "Tautannya mungkin salah, atau data ini bukan milik klinik Anda.", action: `Buka ${back.label}`, actionHref: back.href, art: <TersesatScene /> }} />
  );
}
