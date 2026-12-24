// The list beside a request whose address was opened directly: the waiting ones.
import DaftarPermintaan from "./page";

export default function Default() {
  return <DaftarPermintaan searchParams={Promise.resolve({})} />;
}
