// The list beside an expense whose address was opened directly; no filter is known there.
import DaftarBiaya from "./page";

export default function Default() {
  return <DaftarBiaya searchParams={Promise.resolve({})} />;
}
