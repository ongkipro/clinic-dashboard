"use client";
// Keluar on the vendor host: ends the vendor session (its own auth API and cookies).
import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { buttonVariants } from "../../../components/ui/button";
import { NATIVE_ROW_DANGER } from "../../../components/ui/menu-styles";

/** `menu`: as a row of the account menu; else a button on a page. */
export function VendorSignOut({ menu = false }: { menu?: boolean }) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const router = useRouter();
  return (
    <>
      <button
        type="button"
        className={menu ? NATIVE_ROW_DANGER : `${buttonVariants({ variant: "destructive" })} justify-self-start`}
        aria-disabled={state === "busy"}
        onClick={async () => {
          if (state === "busy") return;
          setState("busy");
          const ok = await fetch("/vendor/api/auth/sign-out", {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: "{}",
          }).then(
            (r) => r.ok,
            () => false,
          );
          if (!ok) return setState("failed");
          router.replace("/vendor/masuk");
        }}
      >
        <LogOut aria-hidden="true" />
        <span>{state === "busy" ? "Keluar…" : "Keluar"}</span>
      </button>
      {state === "failed" && (
        <p role="alert" className={`m-0 text-sm text-muted-foreground ${menu ? "px-2 pb-1" : ""}`}>
          Belum dapat keluar. Coba lagi.
        </p>
      )}
    </>
  );
}
