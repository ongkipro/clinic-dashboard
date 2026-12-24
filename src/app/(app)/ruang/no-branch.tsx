// A clinical page of one branch while the header names none (Ruang Tindakan, Pendampingan, Permintaan Klinis, Apotek), with its scene.
import { PilihCabangScene } from "../../../components/art/scenes";
import { ListPage } from "../../../components/templates/templates";
import { NO_BRANCH } from "./labels";

export function NoBranch({ title }: { title: string }) {
  return <ListPage as="section" title={title} state={{ ...NO_BRANCH, art: <PilihCabangScene /> }} />;
}
