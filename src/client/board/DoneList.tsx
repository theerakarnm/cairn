import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { DoneEntry } from "../../worker/board/shape-board";
import { ChatLink, ExternalLink } from "./ExternalLink";
import { formatFinishedAt } from "./format-date";

/** Finished and cancelled tasks, newest first, folded away until asked for. */
// TODO(scale): the server keeps only the newest DONE_LIMIT; older ones are counted but cannot be opened.
export function DoneList({ entries, total }: { entries: readonly DoneEntry[]; total: number }) {
  const { t } = useTranslation();
  if (entries.length === 0) return null;

  return (
    <details className="border-t-2 border-rule pt-2">
      <summary className="flex min-h-11 cursor-pointer items-center text-2xl font-extrabold">{t("board.doneTitle", { count: total })}</summary>
      {total > entries.length && <p className="muted m-0 mt-3 text-sm">{t("board.doneLatestOnly", { count: entries.length })}</p>}
      <ul className="m-0 mt-3 grid list-none gap-3 p-0">
        {entries.map((entry) => (
          <li key={entry.id} className="min-w-0 border border-rule p-3">
            <p className="wrap-anywhere m-0 font-semibold">
              <Link to={`/tasks/${entry.id}`}>{entry.title}</Link>{" "}
              {entry.status === "cancelled" && <span className="mono inline-block border border-rule px-2">{t("board.cancelled")}</span>}
            </p>
            <p className="muted wrap-anywhere m-0 text-sm">
              {t("board.cardMeta", { first: entry.projectName, second: t("board.cardMeta", { first: entry.backlogTitle, second: t("board.lane", { name: entry.laneName }) }) })}
            </p>
            <p className="muted m-0 text-sm">{t(entry.status === "cancelled" ? "board.cancelledAt" : "board.finishedAt", { date: formatFinishedAt(entry.finishedAt) })}</p>
            <div className="flex flex-wrap gap-x-4">
              <ChatLink url={entry.chatUrl} label={t("board.chatLabel", { title: entry.title })}>
                {t("board.chat")}
              </ChatLink>
              {entry.prUrl !== null && (
                <ExternalLink url={entry.prUrl} label={t("board.prLabel", { title: entry.title })}>
                  {t("board.pr")}
                </ExternalLink>
              )}
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
