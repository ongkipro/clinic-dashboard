"use client";
import { SecurityPanel, type SessionView } from "../../(auth)/security-panel";
import { pageSession, sendJson } from "../_lib/step-up";

async function endSession(id: string): Promise<boolean> {
  const r = await sendJson("session-end", { sessionId: id }, pageSession()).catch(() => null);
  return Boolean(r?.ok);
}

export function VendorSecurity({ lead, email, totpEnabled, sessions }: { lead: React.ReactNode; email: string; totpEnabled: boolean; sessions: SessionView[] }) {
  return (
    <SecurityPanel
      lead={lead}
      base="/vendor/api/auth"
      here="/vendor/keamanan"
      enrolPath="/vendor/aktifkan-2fa"
      email={email}
      totpEnabled={totpEnabled}
      totpRequired
      sessions={sessions}
      endSession={endSession}
    />
  );
}
