import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { BoardChrome } from "../board/BoardChrome";
import { ChatLink, ExternalLink } from "../board/ExternalLink";
import { FlagBadge } from "../board/FlagBadge";

/** The detail page frame: board chrome, a real link back to the board, and the card title as the heading. */
export function CardDetailShell({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <BoardChrome>
      <Link to="/" className="btn btn-outline mb-6">
        {t("card.back")}
      </Link>
      <h1 className="wrap-anywhere m-0 mb-6 text-[clamp(28px,5vw,40px)] leading-[1.25] font-extrabold">{title}</h1>
      {children}
    </BoardChrome>
  );
}

export function CardDetailLoading() {
  const { t } = useTranslation();
  return (
    <p role="status" className="muted m-0">
      {t("card.loading")}
    </p>
  );
}

/** A failed read that is not a 404 or 401, with the board's retry. */
export function CardDetailError({ error, isFetching, onRetry }: { error: unknown; isFetching: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div>
      <FormError>{apiErrorMessage(t, error)}</FormError>
      <button type="button" className="btn btn-outline mt-4" disabled={isFetching} onClick={onRetry}>
        {t("board.retry")}
      </button>
    </div>
  );
}

/** The chat link, and the pull-request link when one is stored. Both stay separate from the title. */
export function CardLinks({ chatUrl, title, prUrl = null }: { chatUrl: string; title: string; prUrl?: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="mt-3 flex flex-wrap gap-x-4">
      <ChatLink url={chatUrl} label={t("board.chatLabel", { title })}>
        {t("board.chat")}
      </ChatLink>
      {prUrl !== null && (
        <ExternalLink url={prUrl} label={t("board.prLabel", { title })}>
          {t("board.pr")}
        </ExternalLink>
      )}
    </div>
  );
}

/** The spec body. Plain React text, so stored markup can never become part of the page. */
export function SpecSection({ spec }: { spec: string | null }) {
  const { t } = useTranslation();
  return (
    <section className="mt-8 border-t-2 border-rule pt-4">
      <h2 className="mono m-0 mb-2 border-b-2 border-rule pb-1">{t("card.spec")}</h2>
      <p className="whitespace-pre-wrap wrap-anywhere m-0">{spec || t("card.noSpec")}</p>
    </section>
  );
}

export function FlagSection({ flag, title }: { flag: { reason: string; chatUrl: string }; title: string }) {
  const { t } = useTranslation();
  return (
    <section className="mt-8 border-2 border-rule p-4">
      <FlagBadge />
      <p className="wrap-anywhere m-0 text-sm">{t("board.reason", { reason: flag.reason })}</p>
      <div className="mt-2">
        <ChatLink url={flag.chatUrl} label={t("board.flagChatLabel", { title })}>
          {t("board.flagChat")}
        </ChatLink>
      </div>
    </section>
  );
}
