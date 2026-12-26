// The search beside a patient whose address was opened directly: empty, so the patient's data has the whole page until somebody searches.
import DaftarPasien from "./page";

export default function Default() {
  return <DaftarPasien searchParams={Promise.resolve({})} />;
}
