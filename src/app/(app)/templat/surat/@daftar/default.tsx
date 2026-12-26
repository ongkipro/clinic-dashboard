// The list beside a letter whose address was opened directly; no filter is known there.
import DaftarSurat from "./page";

export default function Default() {
  return <DaftarSurat searchParams={Promise.resolve({})} />;
}
