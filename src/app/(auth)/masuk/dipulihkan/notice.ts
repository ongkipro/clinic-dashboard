// IAM-15 holder notice (W21 review Minor-3): the signed-in staff member's own unacknowledged "Akses akun dipulihkan" notification
// (account_recovery_used by an Owner, platform_recovery_used through KlinikMu: 0415; addressed to that staff member by account_recovery_use), read under RLS in the active context. Reuses the
// notification acknowledgement (notification_ack) to make the notice one-time; no setting.
import type pg from "pg";

export async function recoveryNotice(db: pg.ClientBase): Promise<{ id: string; at: Date; by: "owner" | "platform" } | null> {
  const { rows } = await db.query(
    `select id, created_at, type from notifications
      where type in ('account_recovery_used', 'platform_recovery_used') and recipient_staff_id = public.app_staff_id() and acknowledged_at is null
      order by created_at desc limit 1`,
  );
  return rows[0] ? { id: rows[0].id, at: rows[0].created_at, by: rows[0].type === "platform_recovery_used" ? "platform" : "owner" } : null;
}
