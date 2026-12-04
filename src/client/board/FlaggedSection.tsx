import { useTranslation } from "react-i18next";
import type { FlaggedCard } from "../../worker/board/shape-board";
import { ExternalLink } from "./ExternalLink";
import { FlagBadge } from "./FlagBadge";

function whereIs(card: FlaggedCard) {
  if (card.kind === "backlog_item" && card.hasLanes) return "board.status.hasLanes";
  return `board.status.${card.status}` as const;
}

/** Every flagged card, pinned above the project rows. */
export function FlaggedSection({ cards }: { cards: readonly FlaggedCard[] }) {
  const { t } = useTranslation();
  if (cards.length === 0) return null;

  return (
    <section aria-labelledby="board-flagged" className="mb-10 border-2 border-rule p-4">
      <h2 id="board-flagged" className="m-0 mb-4 text-2xl font-extrabold">
        {t("board.flaggedTitle", { count: cards.length })}
      </h2>
      <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
        {cards.map((card) => (
          <li key={`pinned-${card.kind}-${card.id}`} className="min-w-0 border border-rule p-3">
            <FlagBadge />
            <p className="wrap-anywhere m-0 mt-2 font-semibold">{card.title}</p>
            <p className="muted wrap-anywhere m-0 text-sm">
              {card.projectName} - {t(whereIs(card))}
            </p>
            <p className="wrap-anywhere m-0 mt-1 text-sm">{t("board.reason", { reason: card.reason })}</p>
            <ExternalLink url={card.flagChatUrl} label={t("board.flagChatLabel", { title: card.title })}>
              {t("board.flagChat")}
            </ExternalLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
