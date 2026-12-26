// The list beside a staff member whose address was opened directly; no filter is known there.
import DaftarStaf from "./page";

export default function Default() {
  return <DaftarStaf searchParams={Promise.resolve({})} />;
}
