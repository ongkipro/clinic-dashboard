// The list beside an invoice whose address was opened directly; no branch is known there.
import DaftarFaktur from "./page";

export default function Default() {
  return <DaftarFaktur searchParams={Promise.resolve({})} />;
}
