// The list beside a lead whose address was opened directly; no stage or filter is known there.
import DaftarLead from "./page";

export default function Default() {
  return <DaftarLead searchParams={Promise.resolve({})} />;
}
