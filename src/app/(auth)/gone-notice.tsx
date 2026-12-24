// A one-time link that can no longer be used (invitation, recovery): what happened, whom to ask, and the way to sign in.
import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import s from "./auth.module.css";

export function GoneNotice({ what, ask }: { what: string; ask: string }) {
  return (
    <div className={s.group} role="status">
      <div className={s.notice}>
        <TriangleAlert aria-hidden="true" />
        <p className={s.lead}>
          <strong>{what}</strong> {ask}
        </p>
      </div>
      <Link prefetch={false} className={`${s.secondaryButton} ${s.cardAction}`} href="/masuk">
        Ke halaman Masuk
      </Link>
    </div>
  );
}
