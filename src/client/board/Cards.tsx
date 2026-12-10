import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { BacklogCard, TaskCard } from "../../worker/board/shape-board";
import { ChatLink, ExternalLink } from "./ExternalLink";
import { FlagBadge } from "./FlagBadge";
import { formatAge } from "./format-date";

const CARD = "min-w-0 border border-rule p-3";

export function BacklogCardView({ card }: { card: BacklogCard }) {
  const { t } = useTranslation();
  return (
    <li className={CARD}>
      {card.isFlagged && <FlagBadge />}
      <p className="wrap-anywhere m-0 font-semibold">{card.title}</p>
      <ChatLink url={card.chatUrl} label={t("board.chatLabel", { title: card.title })}>
        {t("board.chat")}
      </ChatLink>
    </li>
  );
}

function checkpointText(t: TFunction, checkpointAt: number, now: number) {
  const { unit, count } = formatAge(checkpointAt, now);
  return t(`board.checkpointAge.${unit}`, { n: count });
}

export function TaskCardView({ card, now }: { card: TaskCard; now: number }) {
  const { t } = useTranslation();
  return (
    <li className={CARD}>
      {card.isFlagged && <FlagBadge />}
      <p className="muted wrap-anywhere m-0 text-sm">{card.backlogTitle}</p>
      <p className="wrap-anywhere m-0 font-semibold">{card.title}</p>
      <p className="muted wrap-anywhere m-0 text-sm">{t("board.lane", { name: card.laneName })}</p>
      {card.worktreePath !== null && <p className="muted wrap-anywhere m-0 text-sm">{t("board.worktreePath", { path: card.worktreePath })}</p>}
      {card.checkpointAt !== null && <p className="muted m-0 text-sm">{checkpointText(t, card.checkpointAt, now)}</p>}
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
