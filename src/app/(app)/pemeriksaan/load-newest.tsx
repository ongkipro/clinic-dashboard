"use client";
import { RotateCw } from "lucide-react";
import { Button } from "../../../components/ui/button";

export function LoadNewest() {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="justify-self-start"
      onClick={() => window.location.replace(window.location.pathname + window.location.search)}
    >
      <RotateCw aria-hidden="true" />
      Muat Isi Terbaru
    </Button>
  );
}
