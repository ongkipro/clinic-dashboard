// One ready message: the words as they will be sent, "Salin Teks", and the chat of that number when it is known. Nothing is sent from here.
import { cn } from "cn";
import { MessageCircle } from "lucide-react";
import { Button } from "./button";
import { CopyText } from "./copy-text";

// share: no number, the reader picks the chat or the group in WhatsApp; only for a text without a patient, because it goes along in the address.
// primary: sending it is the next step of the page, so WhatsApp is the filled button and stands first.
// bare: the only content of a card, so no box in the box.
export function ReadyText({ name, text, phone, note, share = false, bare = false, primary = false }: { name: string; text: string; phone?: string | null; note?: string; share?: boolean; bare?: boolean; primary?: boolean }) {
  return (
    <div className={`grid min-w-0 gap-2 ${bare ? "" : "rounded-lg border border-border bg-muted/30 p-3"}`}>
      {!bare && <p className="m-0 text-sm font-medium">{name}</p>}
      {note && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
      <p className="m-0 whitespace-pre-line text-sm [overflow-wrap:anywhere]">{text}</p>
      <div className={cn("flex min-w-0 flex-wrap items-start gap-2", primary && phone && "flex-row-reverse justify-end")}>
        <CopyText text={text} name={name} size="sm" />
        {share && !phone && (
          <Button asChild variant="outline" size="sm">
            <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" className="no-underline"><MessageCircle aria-hidden="true" />Bagikan ke WhatsApp</a>
          </Button>
        )}
        {phone && (
          <Button asChild variant={primary ? "default" : "outline"} size="sm">
            <a href={`https://wa.me/${phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" className="no-underline"><MessageCircle aria-hidden="true" />Buka WhatsApp</a>
          </Button>
        )}
      </div>
    </div>
  );
}
