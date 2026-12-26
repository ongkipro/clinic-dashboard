// The name proposed for a point from the place tapped on the drawing (0 to 1000 from the left and from the top). A proposal only: whoever writes the
// point may change it. Pure. Seen from the front the patient's right stands at the viewer's left; seen from behind it is the other way round.
const side = (x: number, from: number, to: number, behind = false) => (x < from ? (behind ? " kiri" : " kanan") : x > to ? (behind ? " kanan" : " kiri") : " tengah");
const half = (x: number, behind = false) => side(x, 500, 499, behind);

function front(x: number, y: number): string {
  const middle = x >= 430 && x <= 570;
  if (y < 340) return `Dahi${side(x, 430, 570)}`;
  if (y < 400 && middle) return "Antara alis";
  if (y < 480) return middle ? "Pangkal hidung" : x < 360 || x > 640 ? `Samping mata${half(x)}` : `Sekitar mata${half(x)}`;
  if (y < 640) return middle ? "Hidung" : `Pipi${half(x)}`;
  if (y < 760) return x >= 400 && x <= 600 ? "Bibir" : `Pipi bawah${half(x)}`;
  return x >= 400 && x <= 600 ? "Dagu" : `Rahang${half(x)}`;
}
function profile(x: number, y: number, which: "kanan" | "kiri"): string {
  const nose = which === "kiri" ? x < 330 : x > 670;
  const mouth = which === "kiri" ? x < 460 : x > 540;
  if (y < 340) return `Dahi ${which}`;
  if (y < 480) return `Samping mata ${which}`;
  if (y < 640) return nose ? "Hidung" : `Pipi ${which}`;
  return mouth ? (y < 760 ? "Bibir" : "Dagu") : `Rahang ${which}`;
}
function body(x: number, y: number, behind: boolean): string {
  if (y < 180) return "Kepala";
  if (y < 500 && (x < 410 || x > 590)) return `Lengan${half(x, behind)}`;
  if (y < 330) return behind ? `Punggung atas${side(x, 470, 530, true)}` : `Dada${side(x, 470, 530)}`;
  if (y < 440) return behind ? `Punggung bawah${side(x, 470, 530, true)}` : `Perut${side(x, 470, 530)}`;
  if (y < 520) return behind ? `Bokong${half(x, true)}` : "Perut bawah";
  return `${y < 690 ? (behind ? "Paha belakang" : "Paha") : "Betis"}${half(x, behind)}`;
}
export function placeName(template: string, x: number, y: number): string {
  switch (template) {
    case "face_front": return front(x, y);
    case "face_left": return profile(x, y, "kiri");
    case "face_right": return profile(x, y, "kanan");
    case "neck": return `${y < 780 ? "Leher" : "Pangkal leher"}${side(x, 430, 570)}`;
    case "body": return body(x, y, false);
    case "body_back": return body(x, y, true);
    default: return "";
  }
}
