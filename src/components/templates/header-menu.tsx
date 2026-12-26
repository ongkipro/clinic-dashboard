"use client";

// The page header's secondary links (PageTitle): each as a link, and the "Lainnya" menu for the ones that do not show inline.
import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";

// download: a plain <a>, never next/link: an export route writes an audit row, so nothing may prefetch it. Without the `download` attribute: the
// route answers with an attachment, and when it refuses it can bring the reader back to a page that says why.
// record: opening it is written to the audit log, so it is not prefetched.
// icon: an element (<Upload />), because a server page cannot hand a component to this client file.
export type HeaderLink = { label: string; href: string; icon?: React.ReactNode; download?: boolean; record?: boolean };

export function HeaderAnchor({ link, ...props }: { link: HeaderLink } & Omit<React.ComponentProps<"a">, "href" | "download">) {
  return link.download ? <a {...props} href={link.href}>{link.icon}{link.label}</a> : <Link {...props} href={link.href} prefetch={link.record ? false : undefined}>{link.icon}{link.label}</Link>;
}

// A phone and an upright tablet list every link; from 900 px only those after the first `visible`, which show beside it (no menu when none are left);
// one alone beside a main button is in it on an upright tablet only;
// on a low screen (globals.css `low`) all of them, so the title, the tabs and the main button keep to one line.
export function HeaderMenu({ links, visible }: { links: HeaderLink[]; visible: number }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className={links.length === 1 ? "hidden min-[700px]:max-[900px]:inline-flex" : links.length <= visible ? "min-[900px]:[@media(min-height:801px)]:hidden" : undefined}>
          <Ellipsis aria-hidden="true" />
          Lainnya
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto max-w-[min(20rem,calc(100vw-2rem))]">
        {links.map((l, i) => (
          <DropdownMenuItem key={l.href} asChild className={`min-h-8 max-md:min-h-[44px] pointer-coarse:min-h-[44px] px-2 [overflow-wrap:anywhere] ${i < visible ? "min-[900px]:[@media(min-height:801px)]:hidden" : ""}`}>
            <HeaderAnchor link={l} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
