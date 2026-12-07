import type { ReactNode } from "react";
import { LINK_CLASS } from "./link-class";
import { isSafeHttpsUrl } from "./safe-url";

type ExternalLinkProps = { url: string; label: string; children: ReactNode };

/** A link out to a chat or PR. Renders nothing when the URL is not a plain https URL. */
export function ExternalLink({ url, label, children }: ExternalLinkProps) {
  if (!isSafeHttpsUrl(url)) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={label} className={LINK_CLASS}>
      {children}
    </a>
  );
}
