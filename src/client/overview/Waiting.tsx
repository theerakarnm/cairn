import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { OverviewWaiting } from "../../worker/board/shape-overview";
import { ChatLink } from "../components/ExternalLink";
import { agoText } from "../project/Badges";
import { projectPath } from "../project/paths";
import { WAITING_ANCHOR } from "./waiting-anchor";

function WaitingCard({ card, now }: { card: OverviewWaiting; now: number }) {
  const { t } = useTranslation();
  return (
    <article className="em-decision">
      <div className="em-caption em-subtle em-decision-trail">
        <Link to={projectPath(card.projectSlug)} className="em-ink em-strong">
          {card.projectName}
        </Link>
        {card.laneName !== null && (
          <>
            <span aria-hidden="true">/</span>
            <span>{t("overview.laneName", { name: card.laneName })}</span>
          </>
        )}
        <span aria-hidden="true">·</span>
        <span>{t("overview.raisedAt", { age: agoText(t, card.flaggedAt, now) })}</span>
      </div>
      <h3 className="em-heading-s em-thai">{card.title}</h3>
      <p className="em-muted">
        <span className="em-subtle">{t("overview.reason")}</span> {card.reason}
      </p>
      <div className="em-row em-decision-actions">
        <ChatLink url={card.flagChatUrl} label={t("overview.openChatLabel", { title: card.title })} className="em-button">
          {t("overview.openChat")} <span aria-hidden="true">↗</span>
        </ChatLink>
        <Link to={card.path} className="em-button em-button--secondary" aria-label={t("overview.openTaskLabel", { title: card.title })}>
          {t("overview.openTask")}
        </Link>
      </div>
    </article>
  );
}

/** Every flag that waits on the owner, newest first. Nothing renders when there is none. */
export function Waiting({ waiting, now }: { waiting: readonly OverviewWaiting[]; now: number }) {
  const { t } = useTranslation();
  if (waiting.length === 0) return null;
  return (
    <section id={WAITING_ANCHOR} aria-labelledby="overview-waiting-title" className="em-section em-waiting">
      <div className="em-section-head">
        <h2 id="overview-waiting-title" className="em-heading-m em-thai">
          {t("overview.waitingTitle")}
        </h2>
        <span className="em-signal">
          <span className="em-dot" aria-hidden="true" />
          {t("overview.waitingCount", { count: waiting.length })}
        </span>
      </div>
      {waiting.map((card) => (
        <WaitingCard key={`${card.kind}-${card.id}`} card={card} now={now} />
      ))}
    </section>
  );
}
