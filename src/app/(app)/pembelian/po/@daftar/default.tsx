// The list beside a PO whose address was opened directly; no search or branch is known there.
import DaftarPo from "./page";

export default function Default() {
  return <DaftarPo searchParams={Promise.resolve({})} />;
}
