import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { BacklogCard, TaskCard } from "../../worker/board/shape-board";
import { ChatLink, ExternalLink } from "./ExternalLink";
import { FlagBadge } from "./FlagBadge";

const CARD = "min-w-0 border border-rule p-3";

export function BacklogCardView({ card }: { card: BacklogCard }) {
  const { t } = useTranslation();
  return (
    <li className={CARD}>
      {card.isFlagged && <FlagBadge />}
      <p className="wrap-anywhere m-0 font-semibold">
        <Link to={`/items/${card.id}`}>{card.title}</Link>
      </p>
      <ChatLink url={card.chatUrl} label={t("board.chatLabel", { title: card.title })}>
        {t("board.chat")}
      </ChatLink>
    </li>
  );
}

export function TaskCardView({ card }: { card: TaskCard }) {
  const { t } = useTranslation();
  return (
    <li className={CARD}>
      {card.isFlagged && <FlagBadge />}
      <p className="muted wrap-anywhere m-0 text-sm">{card.backlogTitle}</p>
      <p className="wrap-anywhere m-0 font-semibold">
        <Link to={`/tasks/${card.id}`}>{card.title}</Link>
      </p>
      <p className="muted wrap-anywhere m-0 text-sm">{t("board.lane", { name: card.laneName })}</p>
      <div className="flex flex-wrap gap-x-4">
        <ChatLink url={card.chatUrl} label={t("board.chatLabel", { title: card.title })}>
          {t("board.chat")}
        </ChatLink>
        {card.prUrl !== null && (
          <ExternalLink url={card.prUrl} label={t("board.prLabel", { title: card.title })}>
            {t("board.pr")}
          </ExternalLink>
        )}
      </div>
    </li>
  );
}
