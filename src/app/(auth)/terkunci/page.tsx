import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import { idleSource } from "../../../auth/idle";
import { getAuth } from "../../../auth/instance";
import { hasIdleLock, IDLE_LOCK_MS } from "../../../auth/policy";
import { roleSource } from "../../../modules/org/identity";
import { appPool } from "../../../modules/org/context/store";
import { PintuKhususScene } from "../../../components/art/scenes";
import { AccountCue } from "../account-cue";
import { ClinicFrame } from "../clinic-frame";
import { SignOutLink } from "../sign-out-link";
import { clinicPage } from "../areas";
import { whileLocked } from "../step-guard";
import { UnlockForm } from "./unlock-form";

export const metadata: Metadata = { title: "Layar Terkunci" };

const TAIL = "Masukkan kata sandi untuk melanjutkan.";
const GENERIC = `Layar dikunci karena tidak ada aktivitas. ${TAIL}`;

// The lock's real duration, from the same rule the session gate applies (src/auth/policy.ts sessionGate): an account
// holding the FO role locks after the fixed IAM-7 120 s; every other clinic account after the shortest SET-35
// `batas_sesi` over its clinics (DEC-142, src/auth/idle.ts). Read without counting as activity; any failure falls back
// to the generic line, never to a wrong number.
async function idleMinutes(): Promise<number | null> {
  try {
    const gate = await (await getAuth()).checkSession(await headers(), { activity: false });
    if (gate.gate === "anonymous") return null;
    const pool = await appPool();
    const roles = await roleSource(pool)(gate.userId);
    if (roles.length === 0) return null;
    const ms = hasIdleLock(roles) ? IDLE_LOCK_MS : await idleSource(pool)(gate.userId, new Date());
    return Math.round(ms / 60_000);
  } catch {
    return null;
  }
}

async function LockLead() {
  const min = await idleMinutes();
  return min ? `Tidak ada aktivitas selama ${min} menit, jadi layar dikunci. ${TAIL}` : GENERIC;
}

// Whose lock this screen was drawn for: somebody else may have signed in in another tab since (actions.ts).
async function Whose() {
  const h = await headers();
  const gate = await getAuth().then((auth) => auth.checkSession(h, { activity: false })).catch(() => null); // the form's own call reports it
  return gate && gate.gate !== "anonymous" && <input type="hidden" name="akun" value={gate.userId} />;
}

export default async function TerkunciPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const asked = clinicPage((await searchParams).ke); // the page that was opened while the session was locked
  await whileLocked(getAuth, asked);
  return (
    <ClinicFrame
      scene={<PintuKhususScene className="block h-auto w-full" />}
      title="Layar terkunci"
      lead={
        <Suspense fallback={GENERIC}>
          <LockLead />
        </Suspense>
      }
    >
      <Suspense>
        <AccountCue auth={getAuth} />
      </Suspense>
      <UnlockForm>
        <input type="hidden" name="ke" value={asked} />
        <Suspense>
          <Whose />
        </Suspense>
      </UnlockForm>
      <SignOutLink prompt="Bukan Anda?" label="Keluar dan masuk sebagai pengguna lain" />
    </ClinicFrame>
  );
}
