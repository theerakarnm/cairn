import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { PageStatus } from "./PageStatus";
import { ProjectShell } from "./ProjectShell";
import { ProjectView } from "./ProjectView";
import { useProjectPage } from "./use-project-pages";

/** The project page, or its loading, not-found and error state. A failed refresh keeps the page that is already on screen. */
export function ProjectContent() {
  const { t } = useTranslation();
  const { project = "" } = useParams();
  const { data, error, isRefetchError, signedOut, refetch, isFetching } = useProjectPage(project);

  if (data && !signedOut) {
    return (
      <ProjectShell projectSlug={project} crumbs={[{ label: data.project.name }]}>
        {isRefetchError && <FormError>{apiErrorMessage(t, error)}</FormError>}
        <ProjectView page={data} />
      </ProjectShell>
    );
  }
  return (
    <ProjectShell projectSlug={project} crumbs={[{ label: project }]}>
      <PageStatus title={project} notFoundTitle={t("projectPage.notFound")} error={error} isFetching={isFetching} retry={() => void refetch()} />
    </ProjectShell>
  );
}
