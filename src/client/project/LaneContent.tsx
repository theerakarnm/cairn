import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import type { LanePage } from "../../worker/board/shape-project";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { LaneView } from "./LaneView";
import { PageStatus } from "./PageStatus";
import { type Crumb, ProjectShell } from "./ProjectShell";
import { laneKey, projectPath } from "./paths";
import { useLanePage } from "./use-project-pages";

function crumbsOf(page: LanePage): Crumb[] {
  const project = { label: page.project.name, to: projectPath(page.project.slug) };
  const lane = { label: laneKey(page.lane) };
  return page.feature === null ? [project, lane] : [project, { label: page.feature.title, to: project.to }, lane];
}

/** The lane page, or its loading, not-found and error state. A failed refresh keeps the page that is already on screen. */
export function LaneContent() {
  const { t } = useTranslation();
  const { project = "", lane = "" } = useParams();
  const { data, error, isRefetchError, signedOut, refetch, isFetching } = useLanePage(project, lane);

  if (data && !signedOut) {
    return (
      <ProjectShell projectSlug={project} crumbs={crumbsOf(data)}>
        {isRefetchError && <FormError>{apiErrorMessage(t, error)}</FormError>}
        <LaneView page={data} />
      </ProjectShell>
    );
  }
  return (
    <ProjectShell projectSlug={project} crumbs={[{ label: project, to: projectPath(project) }, { label: lane }]}>
      <PageStatus title={lane} notFoundTitle={t("lanePage.notFound")} error={error} isFetching={isFetching} retry={() => void refetch()} />
    </ProjectShell>
  );
}
