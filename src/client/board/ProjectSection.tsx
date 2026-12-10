import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectRow } from "../../worker/board/shape-board";
import { BacklogCardView, TaskCardView } from "./Cards";

function Column({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const { t } = useTranslation();
  // A column with nothing in it takes no room on a phone, where the columns stack.
  return (
    <div className={`min-w-0 ${count === 0 ? "max-md:hidden" : ""}`}>
      <h3 className="mono m-0 mb-3 border-b-2 border-rule pb-1">
        {t("board.columnTitle", { title, count })}
      </h3>
      <ul className="m-0 grid list-none gap-3 p-0">{children}</ul>
    </div>
  );
}

function isEmpty({ queue, spec, inProgress, prOpen }: ProjectRow) {
  return queue.length + spec.length + inProgress.length + prOpen.length === 0;
}

/** One project: its four columns, or a single line when it has no open work. */
export function ProjectSection({ project, now }: { project: ProjectRow; now: number }) {
  const { t } = useTranslation();
  const headingId = `project-${project.id}`;

  return (
    <section aria-labelledby={headingId} className="mb-10">
      <h2 id={headingId} className="wrap-anywhere m-0 mb-4 border-b-2 border-rule pb-2 text-2xl font-extrabold">
        {project.name}
      </h2>
      {isEmpty(project) ? (
        <p className="muted m-0">{t("board.noOpenWork")}</p>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-4">
          <Column title={t("board.columns.queue")} count={project.queue.length}>
            {project.queue.map((card) => (
              <BacklogCardView key={card.id} card={card} />
            ))}
          </Column>
          <Column title={t("board.columns.spec")} count={project.spec.length}>
            {project.spec.map((card) => (
              <BacklogCardView key={card.id} card={card} />
            ))}
          </Column>
          <Column title={t("board.columns.inProgress")} count={project.inProgress.length}>
            {project.inProgress.map((card) => (
              <TaskCardView key={card.id} card={card} now={now} />
            ))}
          </Column>
          <Column title={t("board.columns.prOpen")} count={project.prOpen.length}>
            {project.prOpen.map((card) => (
              <TaskCardView key={card.id} card={card} now={now} />
            ))}
          </Column>
        </div>
      )}
    </section>
  );
}
