import { useTranslation } from "react-i18next";
import type { BacklogCard, TaskCard, TaskGroup } from "../../worker/board/shape-board";
import { ExternalLink } from "./ExternalLink";
import { FlagBadge } from "./FlagBadge";

const CARD = "min-w-0 border border-rule p-3";

export function BacklogCardView({ card }: { card: BacklogCard }) {
  const { t } = useTranslation();
  return (
    <li className={CARD}>
      {card.isFlagged && <FlagBadge />}
      <p className="wrap-anywhere m-0 font-semibold">{card.title}</p>
      <ExternalLink url={card.chatUrl} label={t("board.chatLabel", { title: card.title })}>
        {t("board.chat")}
      </ExternalLink>
    </li>
  );
}

function TaskCardView({ card }: { card: TaskCard }) {
  const { t } = useTranslation();
  return (
    <li className={CARD}>
      {card.isFlagged && <FlagBadge />}
      <p className="wrap-anywhere m-0 font-semibold">{card.title}</p>
      <p className="muted wrap-anywhere m-0 text-sm">{t("board.lane", { name: card.laneName })}</p>
      <div className="flex flex-wrap gap-x-4">
        <ExternalLink url={card.chatUrl} label={t("board.chatLabel", { title: card.title })}>
          {t("board.chat")}
        </ExternalLink>
        {card.prUrl !== null && (
          <ExternalLink url={card.prUrl} label={t("board.prLabel", { title: card.title })}>
            {t("board.pr")}
          </ExternalLink>
        )}
      </div>
    </li>
  );
}

export function TaskGroupView({ group }: { group: TaskGroup }) {
  return (
    <li className="min-w-0">
      <p className="wrap-anywhere m-0 mb-2 text-sm font-semibold">{group.title}</p>
      <ul className="m-0 grid list-none gap-2 p-0">
        {group.tasks.map((card) => (
          <TaskCardView key={card.id} card={card} />
        ))}
      </ul>
    </li>
  );
}
