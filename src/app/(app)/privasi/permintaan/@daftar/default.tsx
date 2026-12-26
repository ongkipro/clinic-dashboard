// The list beside a request whose address was opened directly; no filter is known there.
import DaftarPermintaanData from "./page";

export default function Default() {
  return <DaftarPermintaanData searchParams={Promise.resolve({})} />;
}
