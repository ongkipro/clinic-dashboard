// The list beside a receivable whose address was opened directly; no filter is known there.
import DaftarPiutang from "./page";

export default function Default() {
  return <DaftarPiutang searchParams={Promise.resolve({})} />;
}
