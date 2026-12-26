"use client";
// The error of the PO list or of one PO beside it: the other one stays (10 State Copy Patterns; HYG-AUDIT-95, HYG-AUDIT-96).
import { PageError } from "../../../../components/templates/page-error";

export default function PoError({ error, retry }: { error: unknown; retry: () => void }) {
  return <PageError title="Order Pembelian (PO)" message="Data PO belum bisa dimuat." onRetry={retry} error={error} />;
}
