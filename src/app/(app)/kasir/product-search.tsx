"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button } from "../../../components/ui/button";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_HINT } from "../../../components/ui/form-styles";

// Jual Cepat with more products than the reader returns: the search asks the server again. It stays on the page, so the lines already
// chosen are kept (a plain GET form would load the page anew); without JavaScript it is that GET form.
export function ProductSearch({ branch, cari, request, note }: { branch: string | null; cari?: string; request?: string; note: string }) {
  const router = useRouter();
  return (
    <form role="search" method="get" action="/kasir/jual-cepat" className="grid min-w-0 gap-2" onSubmit={(e) => {
      e.preventDefault();
      const q = new URLSearchParams();
      for (const [k, v] of new FormData(e.currentTarget)) if (typeof v === "string" && v.trim()) q.set(k, v.trim());
      router.push(`/kasir/jual-cepat${q.size > 0 ? `?${q}` : ""}`);
    }}>
      {branch && <input type="hidden" name="cabang" value={branch} />}
      {request && <input type="hidden" name="permintaan" value={request} />}{/* the sale filled from a request of the Halaman Pasien stays open while searching */}
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <FormInput type="search" name="cari" defaultValue={cari} aria-label="Cari produk" placeholder="Nama, kode, atau barcode" className="min-w-0 flex-[1_1_9rem] min-[700px]:max-w-80" aria-describedby="jual-cepat-cari-h" />
        <Button type="submit" variant="outline"><Search aria-hidden="true" /> Cari</Button>
      </div>
      <p id="jual-cepat-cari-h" className={FIELD_HINT}>{note}</p>
    </form>
  );
}
