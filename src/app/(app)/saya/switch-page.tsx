// Shared server body of the three switch pages: gates, active context, and the choices.
import { Check } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ROLE_LABEL } from "../../../components/shell/nav";
import { renderedContext } from "../../../modules/org/context/context";
import { requestContext } from "../../../modules/org/context/store";
import { OwnerGrants } from "./owner-grant";
import { BlockedState } from "../../../components/ui/states";
import { type SwitchOption, SwitchForm } from "./switch-form";
import { waitingGrants } from "./switches";

// The one option when there is nothing to switch to, and who can add another.
const ONLY = {
  branch: "Anda hanya memiliki satu cabang. Cabang lain ditambahkan oleh Owner atau Admin Pusat.",
  role: "Anda hanya memiliki satu peran. Peran tambahan diberikan oleh Owner atau Admin Pusat.",
} as const;

/** `first`: asked once after a sign-in on a device that holds no valid choice (masuk/after.ts). Nothing counts as chosen yet, so every option
 *  can be pressed, and the choice leads on to the wanted page or the start page. */
export async function SwitchBody({ kind, first }: { kind: "clinic" | "role" | "branch"; first?: boolean }) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return <BlockedState reason="Akun Anda belum punya peran atau cabang aktif" unblock="Owner atau Admin Pusat klinik Anda dapat menambahkannya" />;
  const a = rc.active;
  // One clinic: nothing to choose here, and the person who came for a branch lands on the page that has them.
  if (kind === "clinic" && a.clinics.length < 2) redirect(a.branches.length > 1 ? "/saya/cabang" : "/saya");
  const ctx = renderedContext(a.context);
  let options: SwitchOption[];
  let label: string;
  if (kind === "branch") {
    label = "Pilih cabang";
    options = [
      ...(a.tenantWide ? [{ value: "semua", label: "Semua Cabang", current: !a.context.activeBranchId }] : []),
      ...a.branches.map((b) => ({ value: b.id, label: b.name, current: a.context.activeBranchId === b.id })),
    ];
  } else if (kind === "role") {
    label = "Pilih peran";
    options = a.roles.map((r) => ({ value: r, label: ROLE_LABEL[r], current: a.context.actingRole === r }));
  } else {
    label = "Pilih klinik";
    options = a.clinics.map((c) => ({ value: c.tenantId, label: c.name, current: a.context.tenantId === c.tenantId }));
  }
  const nothingToSwitch = options.length < 2;
  if (first && nothingToSwitch) redirect("/");
  if (first) return <SwitchForm first kind={kind} label={label} options={options.map((o) => ({ ...o, current: false }))} ctx={ctx} />;
  // Owner grants waiting for this person show on Ganti Peran, also when they hold one role (DEC-031 D7): never hide this page.
  const grants = kind === "role" ? await waitingGrants(a) : [];
  const when = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
  return (
    <div className="grid min-w-0 gap-4">
      {/* With one role the list below already says it. */}
      {!(kind === "role" && nothingToSwitch) && <div className="grid gap-1">
        <p className="m-0 text-sm font-medium text-foreground" data-slot="active-context">
          Aktif: {a.clinic.name} · {a.context.activeBranchId ? a.branches.find((b) => b.id === a.context.activeBranchId)?.name : "Semua Cabang"} · Sebagai {ROLE_LABEL[a.context.actingRole]}
        </p>
        {kind === "clinic" && a.branches.length > 1 && (
          <p className="m-0 text-sm text-muted-foreground">
            Untuk berpindah cabang, buka{" "}
            <Link href="/saya/cabang" prefetch={false} className="font-medium text-primary underline underline-offset-2">Ganti Cabang</Link>.
          </p>
        )}
      </div>}
      {kind === "role" && <OwnerGrants grants={grants.map((g) => ({ id: g.requestId, grantedBy: g.grantedBy, at: `${when.format(g.at)} WIB` }))} ctx={ctx} />}
      {nothingToSwitch ? (
        <div className="grid gap-2">
          {options.length === 1 && (
            <ul aria-label={label} className="m-0 grid list-none overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0">
              <li className="flex min-h-[var(--target)] items-center gap-3 px-4 py-3 text-sm text-foreground">
                <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{options[0].label}</span>
                <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />
                <span className="sr-only">(aktif)</span>
              </li>
            </ul>
          )}
          <p role="status" className="m-0 text-sm text-muted-foreground">{kind === "role" && a.context.actingRole === "owner" ? "Anda hanya memiliki satu peran. Sebagai Owner, Anda dapat memberi peran ke staf di Data Staf." : kind !== "clinic" && ONLY[kind]}</p>
        </div>
      ) : (
        <SwitchForm kind={kind} label={label} options={options} ctx={ctx} />
      )}
    </div>
  );
}
