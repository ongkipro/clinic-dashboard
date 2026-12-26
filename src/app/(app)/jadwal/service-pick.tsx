"use client";
// Papan for one service: only the places where it fits, with a free room and device. The choice is the address (?layanan=).
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { FormSelect } from "../../../components/ui/form-select";

export function ServicePick({ value, services, href }: { value: string; services: { versionId: string; name: string }[]; /** the page with "LAYANAN" in the place of the choice */ href: string }) {
  const router = useRouter();
  const [loading, start] = useTransition();
  return (
    <div className="flex min-w-0 flex-[0_1_15rem] items-center">
      <FormSelect aria-label="Layanan" value={value} searchPlaceholder="Cari layanan…" className="min-h-8 border-dashed border-border max-md:min-h-[44px] pointer-coarse:min-h-[44px]"
        onChange={(e) => { const v = e.target.value; if (v !== value) start(() => router.push(href.replace("LAYANAN", v))); }}>
        <option value="">Semua layanan</option>
        {services.map((x) => <option key={x.versionId} value={x.versionId}>{x.name}</option>)}
      </FormSelect>
      <span role="status" className="sr-only">{loading ? "Memuat papan" : ""}</span>
    </div>
  );
}
