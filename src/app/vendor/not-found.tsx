// Not found inside the vendor console. Rendered per request under the vendor layout (which
// awaits connection()), so its scripts carry the response's CSP nonce.
// A signed-in operator keeps the console (sidebar, breadcrumb, account); anyone else, or a gate that cannot be read, gets the same
// markup as the proxy's answer to an address this host does not know (its style carries the nonce of this response). The gate is only read here, never changed.
import { headers } from "next/headers";
import Link from "next/link";
import { buttonVariants } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/states";
import { NOT_FOUND_CSS, notFoundBody } from "../../lib/not-found-page";
import { TersesatScene } from "./_lib/scene";
import { consoleGate } from "./_lib/server";
import { ConsoleShell, PageHead } from "./_lib/shell";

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
  const user = await signedInUser();
  if (user) {
    return (
      <ConsoleShell user={user} current="/vendor/tidak-ada" leaf={TITLE}>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <PageHead href="" title={TITLE} />
          <EmptyState message="Alamat ini tidak ada atau sudah dipindahkan." art={<TersesatScene />}>
            <Link prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} mt-1 no-underline`} href="/vendor">
              Buka Beranda
            </Link>
          </EmptyState>
        </div>
      </ConsoleShell>
    );
  }
  const nonce = /'nonce-([^']+)'/.exec((await headers()).get("content-security-policy") ?? "")?.[1];
  return (
    <>
      <style nonce={nonce}>{NOT_FOUND_CSS}</style>
      <div dangerouslySetInnerHTML={{ __html: notFoundBody("vendor") }} />
    </>
  );
}
