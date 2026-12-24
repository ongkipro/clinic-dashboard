// One ready message: the words as they will be sent, "Salin Teks", and the chat of that number when it is known. Nothing is sent from here.
import { MessageCircle } from "lucide-react";
import { Button } from "./button";
import { CopyText } from "./copy-text";

export function ReadyText({ name, text, phone, note }: { name: string; text: string; phone?: string | null; note?: string }) {
  return (
    <div className="grid min-w-0 gap-2 rounded-lg border border-border bg-muted/30 p-3">
      <p className="m-0 text-sm font-medium">{name}</p>
      {note && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
      <p className="m-0 whitespace-pre-line text-sm [overflow-wrap:anywhere]">{text}</p>
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <CopyText text={text} name={name} size="sm" />
        {phone && (
          <Button asChild variant="outline" size="sm">
            <a href={`https://wa.me/${phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" className="no-underline"><MessageCircle aria-hidden="true" />Buka WhatsApp</a>
          </Button>
        )}
      </div>
    </div>
  );
}
