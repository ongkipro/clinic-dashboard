"use client";
// The photo of a staff member and of a product (0636), where the application draws a face or names a product. The picture lies over what stands there without it (the initials,
// the neutral icon), at a fixed size: nothing moves when it arrives, and a picture that does not load leaves the fallback. Decoration, so without a name of its own: the name of
// the person or product always stands beside it. `photoUrl` is the address of a file name from modules/org/photos.
import { cn } from "cn";
import { Package } from "lucide-react";
import { createContext, useContext, useState } from "react";

export const photoUrl = (file: string) => `/saya/foto/${file}`;

function Picture({ file }: { file: string }) {
  const [lost, setLost] = useState<string | null>(null);
  if (lost === file) return null;
  // eslint-disable-next-line @next/next/no-img-element -- 480 px at most, behind the sign-in: the image optimiser cannot fetch it
  return <img src={photoUrl(file)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setLost(file)} className="absolute inset-0 size-full rounded-[inherit] bg-card object-cover" />;
}

const Staff = createContext<Record<string, string>>({});
/** The photos of all staff, read once by the shell (loadShell): id -> file name. */
export function StaffPhotos({ files = {}, children }: { files?: Record<string, string>; children: React.ReactNode }) {
  return <Staff.Provider value={files}>{children}</Staff.Provider>;
}
/** Over the initials of a staff member, inside a round box with `relative`. Nothing without a photo. */
export function StaffPhoto({ staffId }: { staffId: string }) {
  const file = useContext(Staff)[staffId];
  return file ? <Picture file={file} /> : null;
}

/** The small picture of a product before its name; `large` at the head of its page. Without a file the neutral box. */
export function ProductPicture({ file, large = false, className }: { file?: string | null; large?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" data-slot="product-picture" className={cn("relative grid shrink-0 place-items-center overflow-hidden border border-border bg-muted text-muted-foreground [&>svg]:size-1/2",
      large ? "size-[min(3.5rem,72px)] rounded-lg min-[700px]:size-[min(4rem,80px)]" : "size-[min(2.25rem,44px)] rounded-md", className)}>
      <Package strokeWidth={1.6} />
      {file && <Picture file={file} />}
    </span>
  );
}
