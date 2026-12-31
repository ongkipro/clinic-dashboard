"use client";
// The camera of the test page. A picture lives only in the memory of this page: no file field, no camera app, no storage of the browser. It goes out by
// itself as soon as it is taken, "tersimpan" is said only after the server answered, and then the page lets go of it. Without an answer it stays here and
// goes again under the same number, so the server keeps it once. A plain fetch, not a Server Action: those wait and send again by themselves.
import { useRouter } from "next/navigation";
import { type RefObject, useEffect, useId, useRef, useState, useTransition } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Checkbox } from "../../../../components/ui/checkbox";
import { Notice } from "../../../../components/ui/notice";
import { CAMERA_TEST } from "../../../../lib/camera-test";
import { preparePhoto } from "../../pemeriksaan/_media/encode";

type Shot = { id: string; blob: Blob; url: string; way: string };
type Said = { tone: "success" | "danger" | "warning"; text: string; reload?: boolean };
type Camera = { stream: MediaStream | null; turn: number };

const LOST = "Belum ada jawaban dari server. Foto hanya ada di halaman ini. Tekan Kirim Ulang; foto tidak akan tercatat dua kali.";
const REFUSED: Record<number, string> = {
  401: "Sesi Anda berakhir atau terkunci. Foto masih ada di halaman ini. Masuk lagi di tab lain, lalu tekan Kirim Ulang.",
  409: "Server sudah punya foto lain dengan nomor yang sama. Buang foto ini, lalu ambil lagi.",
  413: "Foto lebih dari 5 MB. Buang foto ini, lalu ambil lagi.",
  422: "Server menolak foto ini karena tidak utuh. Buang foto ini, lalu ambil lagi.",
};

/** Why the camera did not open. The policy of a page is fixed when its document loads: whoever came here by a link inside the app still has that of the page before. */
function whyNot(e: unknown): Said {
  const policy = (document as { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy;
  const name = e instanceof DOMException ? e.name : "";
  if (!navigator.mediaDevices) return { tone: "danger", text: "Browser ini hanya membuka kamera di alamat HTTPS." };
  if (policy?.allowsFeature("camera") === false) return { tone: "danger", text: "Kamera belum diizinkan untuk halaman ini. Muat ulang halaman, lalu tekan Buka Kamera.", reload: true };
  if (name === "NotAllowedError" || name === "SecurityError") return { tone: "danger", text: "Izin kamera ditolak. Izinkan Kamera di pengaturan situs pada browser ini, muat ulang halaman, lalu tekan Buka Kamera.", reload: true };
  if (name === "NotFoundError" || name === "OverconstrainedError") return { tone: "danger", text: "Kamera tidak ditemukan di perangkat ini." };
  return { tone: "danger", text: "Kamera tidak dapat dibuka. Tutup aplikasi lain yang memakai kamera, lalu coba lagi." };
}

function halt(camera: RefObject<Camera>, video: RefObject<HTMLVideoElement | null>) {
  camera.current.turn += 1; // an opening that still waits for the permission stops itself
  camera.current.stream?.getTracks().forEach((t) => t.stop());
  camera.current.stream = null;
  if (video.current) video.current.srcObject = null;
}

/** One picture: the still photo of the camera where the browser offers it (Chrome on Android), else the picture the video shows now, without loss. */
async function picture(track: MediaStreamTrack, video: HTMLVideoElement): Promise<{ blob: Blob; way: string }> {
  if ("ImageCapture" in window) {
    try {
      const late = new Promise<never>((_, no) => setTimeout(() => no(new Error("late")), 8_000)); // some cameras never answer
      return { blob: await Promise.race([new ImageCapture(track).takePhoto(), late]), way: "foto penuh dari kamera" };
    } catch {
      // the picture of the video, below
    }
  }
  if (video.videoWidth === 0) throw new Error("no picture");
  const c = document.createElement("canvas");
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext("2d")?.drawImage(video, 0, 0);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  c.width = c.height = 0; // frees the pixels now
  if (!blob) throw new Error("no picture");
  return { blob, way: "gambar dari video" };
}

type Answer = { bytes: number; width: number; height: number; arrivals: number };
/** The answer of the server, the status of a refusal, or null when nobody knows whether the photo arrived. */
async function send(shot: Shot): Promise<Answer | number | null> {
  try {
    const r = await fetch(`${CAMERA_TEST}/foto/${shot.id}`, { method: "POST", body: shot.blob, headers: { "content-type": shot.blob.type }, signal: AbortSignal.timeout(30_000) });
    return r.ok ? ((await r.json()) as Answer) : r.status >= 500 ? null : r.status;
  } catch {
    return null;
  }
}

export function CameraTest() {
  const router = useRouter();
  const [, refresh] = useTransition();
  const camera = useRef<Camera>({ stream: null, turn: 0 });
  const video = useRef<HTMLVideoElement>(null);
  const loseId = useId();
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState<"open" | "take" | "send" | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [lose, setLose] = useState(false);
  const [saved, setSaved] = useState(0);
  const [resent, setResent] = useState(0);

  // The camera goes off with the screen or the tab. Whoever leaves the page leaves no photo behind either: the app keeps a page it left for a while.
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState !== "hidden") return;
      halt(camera, video);
      setLive(false);
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      halt(camera, video);
      setLive(false);
      setShot(null);
    };
  }, []);
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);

  async function open() {
    if (busy) return;
    setBusy("open");
    setSaid(null);
    const mine = (camera.current.turn += 1);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1920 } } });
      if (camera.current.turn !== mine || !video.current) stream.getTracks().forEach((t) => t.stop());
      else {
        camera.current.stream = stream;
        video.current.srcObject = stream;
        setLive(true);
        await video.current.play().catch(() => undefined); // it plays by itself (autoPlay); a refusal here says nothing about the camera
      }
    } catch (e) {
      setSaid(whyNot(e));
    }
    setBusy(null);
  }

  function close() {
    halt(camera, video);
    setLive(false);
  }

  async function deliver(photo: Shot, again: boolean) {
    setBusy("send");
    setSaid(null);
    if (again) setResent((n) => n + 1);
    const got = await send(photo);
    const lost = lose && got !== null && typeof got === "object";
    if (lost) setLose(false);
    if (got === null || lost) setSaid({ tone: "warning", text: LOST });
    else if (typeof got === "number") setSaid({ tone: "danger", text: REFUSED[got] ?? `Server menolak foto ini (${got}).` });
    else {
      setShot(null); // the only reference to the photo
      setSaved((n) => n + 1);
      const twice = got.arrivals > 1 ? ` Foto ini sampai ${got.arrivals} kali dan disimpan satu kali.` : "";
      setSaid({ tone: "success", text: `Tersimpan di server uji: ${got.width} × ${got.height}, ${Math.round(got.bytes / 1024)} KB, ${photo.way}.${twice} Foto sudah dilepas dari halaman ini.` });
      refresh(() => router.refresh());
    }
    setBusy(null);
  }

  async function take() {
    const track = camera.current.stream?.getVideoTracks()[0];
    if (busy || shot || !track || !video.current) return;
    setBusy("take");
    setSaid(null);
    const mine = camera.current.turn;
    let photo: Shot;
    try {
      const raw = await picture(track, video.current);
      const { full } = await preparePhoto(raw.blob); // drawn again: at most 2048 px, no place or device data
      if (camera.current.turn !== mine) throw new Error("left"); // the page was left or the screen went off meanwhile
      photo = { id: crypto.randomUUID(), blob: full, url: URL.createObjectURL(full), way: raw.way };
    } catch {
      setSaid({ tone: "danger", text: "Foto tidak dapat diambil. Tutup kamera, buka lagi, lalu ulangi." });
      setBusy(null);
      return;
    }
    setShot(photo);
    await deliver(photo, false);
  }

  function discard() {
    setShot(null);
    setSaid(null);
  }

  return (
    <FormSection title="Kamera" description="Setiap foto langsung dikirim ke server begitu Anda menekan Ambil Foto." stacked>
      <div className="grid min-w-0 gap-3">
        <video ref={video} autoPlay playsInline muted aria-label="Gambar kamera" className={live ? "max-h-[60svh] w-full rounded-[var(--radius-group)] bg-muted object-contain" : "hidden"} />
        {shot && (
          <figure className="m-0 grid min-w-0 gap-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element -- a picture in the memory of this page has no address the image service could read */}
            <img src={shot.url} alt="Foto yang belum tersimpan" className="max-h-[40svh] w-full rounded-[var(--radius-group)] bg-muted object-contain" />
            <figcaption className="text-sm text-muted-foreground">{busy === "send" ? "Mengirim foto ini." : "Foto ini belum tersimpan di server."}</figcaption>
          </figure>
        )}
        {said && (
          <Notice tone={said.tone} action={said.reload ? <Button type="button" variant="outline" onClick={() => location.reload()}>Muat Ulang Halaman</Button> : undefined}>{said.text}</Notice>
        )}
        <div className="flex min-w-0 flex-wrap gap-2 max-[699px]:*:flex-auto">
          {shot && busy !== "send" ? (
            <>
              <Button type="button" variant="outline" onClick={discard}>Buang Foto</Button>
              <Button type="button" onClick={() => void deliver(shot, true)}>Kirim Ulang</Button>
            </>
          ) : live ? (
            <>
              <Button type="button" variant="outline" onClick={close}>Tutup Kamera</Button>
              <Button type="button" aria-busy={busy !== null} aria-disabled={busy !== null} onClick={() => void take()}>{busy === "send" ? "Mengirim" : busy === "take" ? "Mengambil" : "Ambil Foto"}</Button>
            </>
          ) : (
            <Button type="button" aria-busy={busy !== null} aria-disabled={busy !== null} onClick={() => void open()}>Buka Kamera</Button>
          )}
        </div>
        <label htmlFor={loseId} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm [overflow-wrap:anywhere]">
          <Checkbox id={loseId} checked={lose} onCheckedChange={(v) => setLose(v === true)} />
          Anggap jawaban server berikutnya hilang, untuk mencoba Kirim Ulang
        </label>
        <p className="m-0 text-sm tabular-nums text-muted-foreground">{`Sejak halaman ini dibuka: ${saved} foto tersimpan, ${resent} kali kirim ulang.`}</p>
      </div>
    </FormSection>
  );
}
