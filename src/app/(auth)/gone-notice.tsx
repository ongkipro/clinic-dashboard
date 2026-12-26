// A one-time link that can no longer be used (invitation, recovery): what happened, whom to ask, the way to sign in and the way to help.
import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import s from "./auth.module.css";

export function GoneNotice({ what, ask, base = "/masuk" }: { what: string; ask: string; base?: "/masuk" | "/vendor/masuk" }) {
  return (
    <div className={s.group} role="status">
      <div className={s.notice}>
        <TriangleAlert aria-hidden="true" />
        <p className={s.lead}>
          <strong>{what}</strong> {ask}
        </p>
      </div>
      {/* The start page: whoever is signed in already goes on from there, everybody else gets the sign-in. */}
      <Link prefetch={false} className={s.primary} href={base === "/masuk" ? "/" : "/vendor"}>
        Masuk
      </Link>
      <Link prefetch={false} className={`${s.secondaryButton} ${s.stretch}`} href={`${base}/bantuan`}>
        Butuh Bantuan
      </Link>
    </div>
  );
}
