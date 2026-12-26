// The list beside a request whose address was opened directly; no filter is known there.
import DaftarPermintaanData from "../../permintaan/@daftar/page";

export default function Default() {
  return <DaftarPermintaanData searchParams={Promise.resolve({})} />;
}
