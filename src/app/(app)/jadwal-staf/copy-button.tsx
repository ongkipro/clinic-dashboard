"use client";
// "Salin Minggu Lalu" above the week grid (GAPS N06): fills the form, saves nothing, and says what it did under the row.
import { Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../components/ui/button";

export function CopyWeek({ copy, title, print }: { copy?: () => string; title: React.ReactNode; print: React.ReactNode }) {
  const [said, setSaid] = useState("");
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1 basis-32">{title}</div>
      {copy && <Button type="button" variant="outline" size="sm" onClick={() => setSaid(copy())}><Copy aria-hidden="true" />Salin Minggu Lalu</Button>}
      {print}
      <p role="status" data-slot="copy-week" className="m-0 min-w-0 basis-full text-sm empty:hidden [overflow-wrap:anywhere]">{said}</p>
    </div>
  );
}
