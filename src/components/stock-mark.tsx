// How much of a product there is, at the moment of selling or choosing (GF-1): "Ada", "Tinggal 3 pot", "Habis". The figure comes from freeStock (modules/inventory/free).
import { cn } from "cn";
import type { FreeStock } from "../modules/inventory/free";

const FEW = 5; // from here down the number says more than "Ada"
const qty = (n: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 4 }).format(n);
export function stockText(s: FreeStock[string] | null | undefined): string | null {
  return !s ? null : s.free <= 0 ? "Habis" : s.free <= FEW ? `Tinggal ${qty(s.free)} ${s.unit}` : "Ada";
}
/** Nothing for an item without a stock item (a service, a package). */
export function StockMark({ stock, className }: { stock: FreeStock[string] | null | undefined; className?: string }) {
  const text = stockText(stock);
  return text && <span className={cn("text-xs tabular-nums", stock!.free <= 0 ? "font-medium text-destructive" : stock!.free <= FEW ? "font-medium text-warning" : "text-muted-foreground", className)}><span className="sr-only">Stok: </span>{text}</span>;
}
