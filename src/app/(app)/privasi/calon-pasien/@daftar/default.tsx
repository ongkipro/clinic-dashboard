// The list beside a request whose address was opened directly; no filter is known there.
import DaftarCalonPasien from "./page";

export default function Default() {
  return <DaftarCalonPasien searchParams={Promise.resolve({})} />;
}
