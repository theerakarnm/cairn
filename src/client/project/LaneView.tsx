import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { LanePage, LanePageTask } from "../../worker/board/shape-project";
import { ExternalLink } from "../components/ExternalLink";
import { formatFinishedAt } from "../lib/format-date";
import { useNow } from "../lib/use-now";
import { agoText, LaneKeyLabel, LaneStateBadge, ProgressBar, StaleBadge, TaskStatusBadge, WaitingPill } from "./Badges";
import { taskPath } from "./paths";

type Lane = LanePage["lane"];

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function counted(tasks: readonly LanePageTask[]) {
  const kept = tasks.filter((task) => task.status !== "cancelled");
  const withChecklist = kept.filter((task) => task.checklist.total > 0);
  return {
    done: kept.filter((task) => task.status === "done").length,
    total: kept.length,
    checklist: {
      done: withChecklist.reduce((sum, task) => sum + task.checklist.done, 0),
      total: withChecklist.reduce((sum, task) => sum + task.checklist.total, 0),
      tasks: withChecklist.length,
    },
  };
}

function Head({ lane, tasks }: { lane: Lane; tasks: readonly LanePageTask[] }) {
  const { t } = useTranslation();
  const { done, total, checklist } = counted(tasks);
  return (
    <div className="em-lane-head">
      <div className="em-row">
        <LaneKeyLabel lane={lane} />
        {lane.isWaiting && <WaitingPill />}
        <LaneStateBadge state={lane.state} />
        {lane.isStale && <StaleBadge />}
      </div>
      <h1 className="em-heading-l">{lane.name}</h1>
      <div className="em-progress-row">
        {checklist.tasks > 0 ? (
          <>
            <ProgressBar done={checklist.done} total={checklist.total} isComplete={checklist.done === checklist.total} />
            <span className="em-caption em-muted">{t("lanePage.checklistProgress", { done: checklist.done, total: checklist.total, count: checklist.tasks })}</span>
          </>
        ) : (
          <>
            <ProgressBar done={done} total={total} />
            <span className="em-caption em-muted">{t("lanePage.progress", { done, total })}</span>
          </>
        )}
      </div>
    </div>
  );
}

function RunPanel({ lane }: { lane: Lane }) {
  const { t } = useTranslation();
  const now = useNow();
  const unknown = t("lanePage.unknown");
  return (
    <section aria-labelledby="lane-run" className="em-panel">
      <h2 id="lane-run" className="em-heading-s em-thai">
        {t("lanePage.run")}
      </h2>
      <dl className="em-kv">
        <Field label={t("lanePage.repo")}>{lane.repo === null ? unknown : <span className="em-data">{lane.repo}</span>}</Field>
        <Field label={t("lanePage.branch")}>{lane.branch === null ? unknown : <span className="em-data">{lane.branch}</span>}</Field>
        <Field label={t("lanePage.pr")}>
          {lane.prUrl === null ? (
            t("lanePage.none")
          ) : (
            <ExternalLink url={lane.prUrl} label={t("lanePage.prLabel", { name: lane.name })}>
              {t("lanePage.prLink")}
            </ExternalLink>
          )}
        </Field>
        <Field label={t("lanePage.model")}>
          {lane.model === null ? unknown : lane.effort === null ? lane.model : t("lanePage.modelValue", { model: lane.model, effort: lane.effort })}
        </Field>
        <Field label={t("lanePage.attempts")}>{t("lanePage.attemptsValue", { count: lane.attempts ?? 0 })}</Field>
        <Field label={t("lanePage.checkpoint")}>
          {lane.lastWipAt === null ? t("lanePage.none") : t("lanePage.checkpointValue", { time: formatFinishedAt(lane.lastWipAt), age: agoText(t, lane.lastWipAt, now) })}
        </Field>
      </dl>
    </section>
  );
}

function MachinePanel({ lane }: { lane: Lane }) {
  const { t } = useTranslation();
  const unknown = t("lanePage.unknown");
  return (
    <section aria-labelledby="lane-machine" className="em-panel em-panel--sunken">
      <h2 id="lane-machine" className="em-heading-s em-thai">
        {t("lanePage.machine")}
      </h2>
      <dl className="em-kv">
        <Field label={t("lanePage.worktree")}>{lane.worktreePath === null ? unknown : <span className="em-data">{lane.worktreePath}</span>}</Field>
        <Field label={t("lanePage.dirty")}>{lane.dirtyFiles === null ? unknown : t("lanePage.dirtyValue", { count: lane.dirtyFiles })}</Field>
        <Field label={t("lanePage.unpushed")}>{lane.unpushedCommits === null ? unknown : t("lanePage.unpushedValue", { count: lane.unpushedCommits })}</Field>
      </dl>
      <div className="em-note">
        <span className="em-caption em-subtle">{lane.lastWipAt === null ? t("lanePage.note") : t("lanePage.noteAt", { time: formatFinishedAt(lane.lastWipAt) })}</span>
        <p className="em-note-text">{lane.notes ?? t("lanePage.noNote")}</p>
      </div>
    </section>
  );
}

function TaskRow({ to, task }: { to: string; task: LanePageTask }) {
  const { t } = useTranslation();
  return (
    <li>
      <Link to={to} className={`em-task-row ${task.isFlagged ? "em-task-row--waiting" : ""}`}>
        <span className="em-task-title em-body-s">{task.title}</span>
        <span className="em-task-checklist">
          {task.checklist.total === 0 ? (
            <span className="em-caption em-subtle">{t("lanePage.noChecklist")}</span>
          ) : (
            <>
              <ProgressBar done={task.checklist.done} total={task.checklist.total} isComplete={task.checklist.done === task.checklist.total} />
              <span className="em-data">{t("taskPage.checklistProgress", task.checklist)}</span>
            </>
          )}
        </span>
        <span className="em-task-badge">{task.isFlagged ? <WaitingPill /> : <TaskStatusBadge status={task.status} />}</span>
      </Link>
    </li>
  );
}

function Tasks({ page }: { page: LanePage }) {
  const { tasks } = page;
  const { t } = useTranslation();
  const done = tasks.filter((task) => task.status === "done").length;
  return (
    <section aria-labelledby="lane-tasks" className="em-stack">
      <div className="em-section-head">
        <h2 id="lane-tasks" className="em-heading-m em-thai em-grow">
          {t("lanePage.tasks")}
        </h2>
        <span className="em-caption em-subtle">{t("lanePage.taskCount", { count: tasks.length, done })}</span>
      </div>
      {tasks.length === 0 ? (
        <p className="em-caption em-muted">{t("lanePage.tasksEmpty")}</p>
      ) : (
        <ul className="em-card">
          {tasks.map((task) => (
            <TaskRow key={task.id} to={taskPath(page.project.slug, page.lane, task.id)} task={task} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** One lane: who and where it runs, what is on the machine, and its tasks. */
export function LaneView({ page }: { page: LanePage }) {
  return (
    <>
      <Head lane={page.lane} tasks={page.tasks} />
      <div className="em-panels">
        <RunPanel lane={page.lane} />
        <MachinePanel lane={page.lane} />
      </div>
      <Tasks page={page} />
    </>
  );
}
