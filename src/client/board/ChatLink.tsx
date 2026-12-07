import type { ReactNode } from "react";
import { isThreadLink } from "../../shared/chat-link";
import { LINK_CLASS } from "./link-class";
import { isSafeHttpsUrl } from "./safe-url";

type ChatLinkProps = { url: string; label: string; children: ReactNode };

/** A chat link: a plain https URL opens in a new tab, a thread link opens in place. Anything else renders nothing. */
export function ChatLink({ url, label, children }: ChatLinkProps) {
  if (isThreadLink(url)) {
    // No target: a new browsing context could swallow the custom scheme.
    return (
      <a href={url} aria-label={label} className={LINK_CLASS}>
        {children}
      </a>
    );
  }
  if (!isSafeHttpsUrl(url)) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={label} className={LINK_CLASS}>
      {children}
    </a>
  );
}
