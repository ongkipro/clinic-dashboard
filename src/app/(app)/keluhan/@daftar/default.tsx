// The list beside a complaint whose address was opened directly; no filter is known there.
import DaftarKeluhan from "./page";

export default function Default() {
  return <DaftarKeluhan searchParams={Promise.resolve({})} />;
}
