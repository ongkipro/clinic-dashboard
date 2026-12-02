// UI-5 state patterns (10 §State Copy Patterns). Copy is passed in by the screen; these
// components fix the shape: loading is a skeleton with no text, empty states carry one
// action, errors carry recovery, blocked states say why and who can unblock.
import { AlertCircle, CheckCircle2, Inbox, Lock, SearchX, ShieldAlert } from "lucide-react";
import { Button } from "./button";
import { Skeleton } from "./skeleton";

export { Skeleton };

export function LoadingList({ rows = 3, label = "Memuat" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="grid gap-2.5">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full rounded-[var(--radius-group)]" />
      ))}
    </div>
  );
}

function Panel({
  children,
  role,
  icon,
  tone = "default",
}: {
  children: React.ReactNode;
  role?: "status" | "alert";
  icon?: React.ReactNode;
  tone?: "default" | "danger" | "warning";
}) {
  const toneCls =
    tone === "danger"
      ? "border-destructive/30 bg-danger-soft/55"
      : tone === "warning"
        ? "border-warning/30 bg-warning-soft/55"
        : "border-border bg-card";
  return (
    <div
      role={role}
      className={`flex min-w-0 items-start gap-3 rounded-[var(--radius-group)] border p-4 shadow-xs ${toneCls}`}
    >
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="grid min-w-0 flex-1 justify-items-start gap-2.5">{children}</div>
    </div>
  );
}

// "Belum ada {objek}." + primary action
export function EmptyState({ message, action, onAction }: { message: string; action?: string; onAction?: () => void }) {
  return (
    <Panel role="status" icon={<Inbox aria-hidden="true" className="size-4 text-muted-foreground" />}>
      <p className="m-0 text-sm text-muted-foreground">{message}</p>
      {action && (
        <Button size="sm" onClick={onAction}>
          {action}
        </Button>
      )}
    </Panel>
  );
}

// "Tidak ada {objek} untuk filter ini." + "Hapus Filter"
export function FilteredEmptyState({ message, onClear }: { message: string; onClear?: () => void }) {
  return (
    <Panel role="status" icon={<SearchX aria-hidden="true" className="size-4 text-muted-foreground" />}>
      <p className="m-0 text-sm text-muted-foreground">{message}</p>
      <Button variant="outline" size="sm" onClick={onClear}>
        Hapus Filter
      </Button>
    </Panel>
  );
}

// TD-51 message + "Coba Lagi"
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Panel role="alert" tone="danger" icon={<AlertCircle aria-hidden="true" className="size-4 text-destructive" />}>
      <p className="m-0 text-sm font-medium text-destructive">{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Coba Lagi
      </Button>
    </Panel>
  );
}

// "Anda tidak memiliki akses ke {objek}."
export function PermissionState({ object }: { object: string }) {
  return (
    <Panel role="status" icon={<Lock aria-hidden="true" className="size-4 text-muted-foreground" />}>
      <p className="m-0 text-sm text-muted-foreground">Anda tidak memiliki akses ke {object}.</p>
    </Panel>
  );
}

// "{alasan}. {siapa} dapat {membuka}." A caller's own trailing full stop is dropped, so the sentence never ends in "..".
const sentence = (s: string) => `${s.replace(/\.+$/, "")}.`;
export function BlockedState({ reason, unblock }: { reason: string; unblock: string }) {
  return (
    <Panel role="status" tone="warning" icon={<ShieldAlert aria-hidden="true" className="size-4 text-warning" />}>
      <p className="m-0 text-sm">
        <span className="font-semibold text-foreground">{sentence(reason)}</span>{" "}
        <span className="text-[var(--label-2)]">{sentence(unblock)}</span>
      </p>
    </Panel>
  );
}

// Short past tense, no exclamation.
export function SuccessNotice({ message }: { message: string }) {
  return (
    <p
      role="status"
      className="m-0 flex items-center gap-2 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success"
    >
      <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
}
