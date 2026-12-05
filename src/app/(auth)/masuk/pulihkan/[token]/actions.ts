"use server";
// IAM-15 recovery link (/masuk/pulihkan/<token>): the holder sets a new password. The token names the grant; the account comes from the
// grant only. On success the old authenticator and backup codes are gone and every session has ended (src/auth/server.ts
// recoverAccount); the next sign-in enrols a new authenticator. Any unusable link gets one neutral answer.
import { redirect } from "next/navigation";
import { getAuth } from "../../../../../auth/instance";
import { RECOVERY_TOKEN, recoverWithLink } from "../../../../../auth/recovery";
import { appPool } from "../../../../../modules/org/context/store";
import { GONE } from "./copy";

export type RecoverState = { error?: string };

export async function recoverAction(_prev: RecoverState, form: FormData): Promise<RecoverState> {
  const token = form.get("token");
  const password = form.get("password");
  const confirm = form.get("confirm");
  if (typeof token !== "string" || !RECOVERY_TOKEN.test(token)) return { error: GONE };
  if (typeof password !== "string" || typeof confirm !== "string" || password.length > 128) return { error: "Masukkan kata sandi." };
  if (password !== confirm) return { error: "Kedua kata sandi tidak sama." };
  const out = await recoverWithLink(await appPool(), await getAuth(), token, password);
  if (out === "gone") return { error: GONE };
  if (out !== "ok") return { error: out.policy };
  redirect("/masuk?pulihkan=selesai");
}
