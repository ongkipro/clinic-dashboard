// Not found inside the vendor console. Rendered per request under the vendor layout (which
// awaits connection()), so its scripts carry the response's CSP nonce.
// A signed-in operator keeps the console (sidebar, breadcrumb, account); anyone else, or a gate that cannot be read, gets the plain
// screen. The gate is only read here, never changed.
import Link from "next/link";
import { TersesatScene } from "../../components/art/scenes";
import { consoleGate } from "./_lib/server";
import { ConsoleShell } from "./_lib/shell";
import { ScreenBrand } from "./_lib/screen-brand";
import s from "./_lib/console.module.css";

const TITLE = "Halaman tidak ditemukan";

async function signedInUser() {
  try {
    const g = await consoleGate();
    return g.kind === "ok" ? g.user : null;
  } catch {
    return null;
  }
}

export default async function VendorNotFound() {
  const body = (scene?: React.ReactNode) => (
    <div className={s.box}>
      {scene}
      <p className={s.boxText}>Alamat ini tidak ada atau sudah dipindahkan.</p>
      <Link prefetch={false} className={s.plain} href="/vendor/tenant">
        Buka Klinik
      </Link>
    </div>
  );
  const user = await signedInUser();
  if (user) {
    return (
      <ConsoleShell user={user} current="/vendor/tidak-ada" leaf={TITLE}>
        <div className={`${s.page} @container`}>
          <h1 className={s.title}>{TITLE}</h1>
          {body(<TersesatScene />)}
        </div>
      </ConsoleShell>
    );
  }
  return (
    <main className={s.screen}>
      <div className={`${s.panel} @container`}>
        <TersesatScene />
        <ScreenBrand />
        <h1 className={s.title}>{TITLE}</h1>
        {body()}
      </div>
    </main>
  );
}
