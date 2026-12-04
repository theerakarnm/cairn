import type { ReactNode } from "react";
import { Wordmark } from "./Wordmark";

type PublicPlaceholderProps = {
  title: string;
  /** Line under the title. */
  description: string;
  children?: ReactNode;
};

/** A plain public screen: wordmark, title and one line of text (the Not Found page). */
export function PublicPlaceholder({ title, description, children }: PublicPlaceholderProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg px-[5vw] pt-7 pb-12 text-fg">
      <div>
        <Wordmark />
      </div>
      <main className="flex flex-1 items-center py-8">
        <div className="mx-auto w-full max-w-[420px]">
          <h1 className="mt-3 mb-1.5 text-5xl leading-[1.25] font-extrabold">{title}</h1>
          <p className="muted m-0 text-base">{description}</p>
          {children}
        </div>
      </main>
    </div>
  );
}
