import { useTranslation } from "react-i18next";
import type { TaskPage, TimelineEntry } from "../../worker/board/shape-project";
import { ChatLink, ExternalLink } from "../components/ExternalLink";
import { formatClock, formatFinishedAt } from "../lib/format-date";
import { ProgressBar, TaskStatusBadge, WaitingPill } from "./Badges";

type Task = TaskPage["task"];

const EVENTS = {
  created: "taskPage.event.created",
  pr_opened: "taskPage.event.pr_opened",
  pr_updated: "taskPage.event.pr_updated",
  updated: "taskPage.event.updated",
  flag_raised: "taskPage.event.flag_raised",
  finished: "taskPage.event.finished",
  cancelled: "taskPage.event.cancelled",
  checklist_set: "taskPage.event.checklist_set",
  checklist_ticked: "taskPage.event.checklist_ticked",
} as const satisfies Record<TimelineEntry["kind"], string>;

// A newer server may send a kind this client does not know yet.
function eventLabel(kind: string) {
  return Object.hasOwn(EVENTS, kind) ? EVENTS[kind as TimelineEntry["kind"]] : "taskPage.event.unknown";
}

/** The GitHub mark (Primer Octicons, MIT). */
function GithubMark() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className="flex-none">
      <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
    </svg>
  );
}

/** Only a move GitHub made is named; a writer role (or a role this client does not know) shows nothing. */
function EventActor({ actorRole }: { actorRole: string | null }) {
  const { t } = useTranslation();
  if (actorRole !== "github") return null;
  return (
    <div className="em-caption em-subtle em-timeline-actor">
      <GithubMark />
      {t("taskPage.actor.github")}
    </div>
  );
}

function Arrow() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M2 7h9M7.5 3.5 11 7l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Head({ task, repo }: { task: Task; repo: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="em-task-head">
      <div className="em-lane-head em-task-title-block">
        <div className="em-row">
          {task.isFlagged && <WaitingPill />}
          <TaskStatusBadge status={task.status} />
        </div>
        <h1 className="em-heading-l">{task.title}</h1>
        {(task.prUrl !== null || repo !== null) && (
          <div className="em-meta em-caption em-muted">
            {task.prUrl !== null && (
              <ExternalLink url={task.prUrl} label={t("taskPage.prLinkLabel", { title: task.title })} className="em-link">
                {t("taskPage.prLink")}
              </ExternalLink>
            )}
            {task.prUrl !== null && repo !== null && <span aria-hidden="true">·</span>}
            {repo !== null && <span className="em-data">{repo}</span>}
          </div>
        )}
      </div>
      <div className="em-task-actions">
        <ChatLink url={task.chatUrl} label={t("taskPage.chatLabel", { title: task.title })} className="em-button">
          {t("taskPage.chat")}
          <Arrow />
        </ChatLink>
        {task.prUrl !== null && (
          <ExternalLink url={task.prUrl} label={t("taskPage.prButtonLabel", { title: task.title })} className="em-button em-button--secondary">
            {t("taskPage.prButton")}
          </ExternalLink>
        )}
      </div>
    </div>
  );
}

function FlagNote({ flag }: { flag: NonNullable<Task["flag"]> }) {
  const { t } = useTranslation();
  return (
    <div role="note" className="em-flag-note">
      <span className="em-dot em-dot--signal em-flag-note-dot" aria-hidden="true" />
      <div className="em-flag-note-body">
        <strong>{t("taskPage.flagTitle", { time: formatFinishedAt(flag.raisedAt) })}</strong>
        <p className="em-flag-note-reason">{flag.reason}</p>
      </div>
    </div>
  );
}

function Description({ description }: { description: string | null }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="task-description" className="em-panel em-panel--full">
      <h2 id="task-description" className="em-heading-s em-thai">
        {t("taskPage.description")}
      </h2>
      {description === null ? <p className="em-caption em-muted">{t("taskPage.descriptionEmpty")}</p> : <p className="em-note-text">{description}</p>}
    </section>
  );
}

function Tick() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M2.5 6.2l2.3 2.3 4.7-5" />
    </svg>
  );
}

function Checklist({ items }: { items: TaskPage["checklist"] }) {
  const { t } = useTranslation();
  const done = items.filter((item) => item.doneAt !== null).length;
  const total = items.length;
  return (
    <section aria-labelledby="task-checklist" className="em-panel em-panel--wide">
      <div className="em-checklist-head">
        <h2 id="task-checklist" className="em-heading-s em-thai">
          {t("taskPage.checklist")}
        </h2>
        <ProgressBar done={done} total={total} isComplete={total > 0 && done === total} />
        <span className="em-data">{t("taskPage.checklistProgress", { done, total })}</span>
      </div>
      {total === 0 ? (
        <p className="em-caption em-muted">{t("taskPage.checklistEmpty")}</p>
      ) : (
        <ul className="em-checklist">
          {items.map((item) => (
            <li key={item.id} className="em-checklist-item">
              <span className={`em-checkbox ${item.doneAt === null ? "" : "em-checkbox--ticked"}`} role="img" aria-label={t(item.doneAt === null ? "taskPage.unticked" : "taskPage.ticked")}>
                {item.doneAt !== null && <Tick />}
              </span>
              <span className="em-body-s em-thai em-checklist-text">{item.text}</span>
              <span className={`em-caption em-thai em-subtle ${item.doneAt === null ? "" : "em-data"}`}>
                {item.doneAt === null ? t("taskPage.unticked") : t("taskPage.tickedAt", { time: formatClock(item.doneAt) })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Timeline({ entries, isOpen }: { entries: readonly TimelineEntry[]; isOpen: boolean }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="task-timeline" className="em-panel em-panel--sunken em-panel--narrow">
      <h2 id="task-timeline" className="em-heading-s em-thai">
        {t("taskPage.timeline")}
      </h2>
      <ol className="em-timeline">
        {entries.map((entry, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: entries never reorder, and two may share a kind and a time
          <li key={index} className="em-timeline-item">
            <span className={`em-timeline-dot ${entry.kind === "flag_raised" ? "em-timeline-dot--signal" : ""}`} aria-hidden="true" />
            <div>
              <div className="em-body-s em-thai">{t(eventLabel(entry.kind))}</div>
              <div className="em-caption em-data em-subtle">{formatFinishedAt(entry.at)}</div>
              <EventActor actorRole={entry.actorRole} />
            </div>
          </li>
        ))}
        {isOpen && (
          <li className="em-timeline-item">
            <span className="em-timeline-dot em-timeline-dot--pending" aria-hidden="true" />
            <div>
              <div className="em-body-s em-thai em-subtle">{t("taskPage.event.finished")}</div>
              <div className="em-caption em-subtle">{t("taskPage.notFinished")}</div>
            </div>
          </li>
        )}
      </ol>
    </section>
  );
}

/** One task: its status and links, the flag waiting on the owner, what it is for, its checklist and its history. */
export function TaskView({ page }: { page: TaskPage }) {
  const { task } = page;
  return (
    <>
      <Head task={task} repo={page.repo} />
      {task.flag !== null && <FlagNote flag={task.flag} />}
      <Description description={task.description} />
      <div className="em-panels">
        <Checklist items={page.checklist} />
        <Timeline entries={page.timeline} isOpen={task.status === "in_progress" || task.status === "pr_open"} />
      </div>
    </>
  );
}
