import type { ReactNode } from "react";
import { isHttpsLink, isThreadLink } from "../../shared/links";

const LINK_CLASS = "inline-flex min-h-11 items-center text-sm";

type LinkProps = { url: string; label: string; children: ReactNode; className?: string };

/** A link out to a PR. Renders nothing when the URL is not a plain https URL. */
export function ExternalLink({ url, label, children, className = LINK_CLASS }: LinkProps) {
  if (!isHttpsLink(url)) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={label} className={className}>
      {children}
    </a>
  );
}

/** A chat link. A thread link opens in place; anything else is an external link. */
export function ChatLink({ url, label, children, className = LINK_CLASS }: LinkProps) {
  if (isThreadLink(url)) {
    // No target: a new browsing context could swallow the custom scheme.
    return (
      <a href={url} aria-label={label} className={className}>
        {children}
      </a>
    );
  }
  return (
    <ExternalLink url={url} label={label} className={className}>
      {children}
    </ExternalLink>
  );
}
