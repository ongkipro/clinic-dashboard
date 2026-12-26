// Export job states and the download rule (PR-52; T-122). No Node imports: the /ekspor client forms load this file through model.ts.
export const EXPIRY_MS = 24 * 60 * 60 * 1000; // PR-52 Scenario: 24 hours from completed_at

export const STATES = ["queued", "running", "ready", "failed", "expired"] as const;
export type ExportState = (typeof STATES)[number];
export const EXPORTABLE_STATES = ["live", "suspended", "exit"] as const;

export const expiresAt = (completedAt: Date): Date => new Date(completedAt.getTime() + EXPIRY_MS);

export type DownloadDecision = { ok: true } | { ok: false; code: "ERR_EXPIRED" | "ERR_VERSION_CONFLICT"; reason: string };

export function canDownload(
  e: { state: ExportState; completedAt: Date | null; purgedAt?: Date | null; tenantState?: string },
  now: Date,
): DownloadDecision {
  if (e.tenantState && !(EXPORTABLE_STATES as readonly string[]).includes(e.tenantState)) {
    return { ok: false, code: "ERR_VERSION_CONFLICT", reason: `tenant_${e.tenantState}` };
  }
  if (e.state === "expired" || e.purgedAt) return { ok: false, code: "ERR_EXPIRED", reason: "expired" };
  if (e.state !== "ready" || !e.completedAt) return { ok: false, code: "ERR_VERSION_CONFLICT", reason: `not_ready:${e.state}` };
  if (now.getTime() >= expiresAt(e.completedAt).getTime()) return { ok: false, code: "ERR_EXPIRED", reason: "expired" };
  return { ok: true };
}
