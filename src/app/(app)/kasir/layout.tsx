// The payment forms below Kasir ask which machine took the money (MF-7). The list is read beside the page, never before it.
import { MachinesProvider } from "./machines";
import { machinesNow } from "./machines-now";

export default function KasirLayout({ children }: { children: React.ReactNode }) {
  return <MachinesProvider list={machinesNow()}>{children}</MachinesProvider>;
}
