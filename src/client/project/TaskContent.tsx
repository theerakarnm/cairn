import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import type { TaskPage } from "../../worker/board/shape-project";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { PageStatus } from "./PageStatus";
import { type Crumb, ProjectShell } from "./ProjectShell";
import { laneKey, lanePath, projectPath } from "./paths";
import { TaskView } from "./TaskView";
import { useTaskPage } from "./use-project-pages";

function crumbsOf(page: TaskPage): Crumb[] {
  const project = { label: page.project.name, to: projectPath(page.project.slug) };
  const lane = { label: laneKey(page.lane), to: lanePath(page.project.slug, page.lane) };
  const task = { label: page.task.title };
  return page.feature === null ? [project, lane, task] : [project, { label: page.feature.title, to: project.to }, lane, task];
}

/** The task page, or its loading, not-found and error state. A failed refresh keeps the page that is already on screen. */
export function TaskContent() {
  const { t } = useTranslation();
  const { project = "", lane = "", task = "" } = useParams();
  const { data, error, isRefetchError, signedOut, refetch, isFetching } = useTaskPage(project, lane, task);

  if (data && !signedOut) {
    return (
      <ProjectShell projectSlug={project} crumbs={crumbsOf(data)}>
        {isRefetchError && <FormError>{apiErrorMessage(t, error)}</FormError>}
        <TaskView page={data} />
      </ProjectShell>
    );
  }
  return (
    <ProjectShell projectSlug={project} crumbs={[{ label: project, to: projectPath(project) }, { label: lane }, { label: task }]}>
      <PageStatus title={task} notFoundTitle={t("taskPage.notFound")} error={error} isFetching={isFetching} retry={() => void refetch()} />
    </ProjectShell>
  );
}
