import type { ReactNode } from "react";
import { AppHeader } from "../components/AppHeader";

type Props = { title: string; children: ReactNode };

/** The system page's layout until it gets the new design: the shared header, then the page title and body. */
export function AppShell({ title, children }: Props) {
  return (
    <div className="em" lang="th">
      <AppHeader current="system" />
      <main className="em-main">
        <h1 className="em-heading-l">{title}</h1>
        {children}
      </main>
    </div>
  );
}
