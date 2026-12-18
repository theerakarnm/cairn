import type { TFunction } from "i18next";
import { type FormEvent, Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { type SettingsProject, setProjectRepoSchema } from "../../shared/schemas/project-repo";
import { apiErrorMessage } from "../api/error-message";
import { ApiRequestError } from "../api/request-error";
import { FormError } from "../auth/FormError";
import { Block, Table } from "../components/TableBlock";
import { useSetProjectRepo } from "./use-writer-tokens";

// The server answers 409 only for a repo another project has, and 400 only for a repo that is not owner/name.
function repoErrorMessage(t: TFunction, error: unknown) {
  if (error instanceof ApiRequestError && error.code === "CONFLICT") return t("settings.repos.taken");
  if (error instanceof ApiRequestError && error.code === "VALIDATION_ERROR") return t("settings.repos.invalid");
  return apiErrorMessage(t, error);
}

type EditorProps = { project: SettingsProject; pending: boolean; error: Error | null; onSave: (repo: string | null) => void; onCancel: () => void };

function RepoEditor({ project, pending, error, onSave, onCancel }: EditorProps) {
  const { t } = useTranslation();
  // Seeded once, when it opens: a background refetch must not wipe what the owner typed.
  const [value, setValue] = useState(project.repo ?? "");
  const [isInvalid, setIsInvalid] = useState(false);
  const fieldId = `settings-repo-${project.id}`;
  const message = isInvalid ? t("settings.repos.invalid") : error ? repoErrorMessage(t, error) : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = setProjectRepoSchema.safeParse({ repo: value });
    setIsInvalid(!parsed.success);
    if (parsed.success) onSave(parsed.data.repo);
  };

  const clear = () => {
    setIsInvalid(false);
    onSave(null);
  };

  return (
    <form className="em-inline-panel" noValidate onSubmit={submit}>
      <div className="form-field">
        <label htmlFor={fieldId} className="em-caption em-muted">
          {t("settings.repos.label", { name: project.name })}
        </label>
        <input
          id={fieldId}
          className="input em-data"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          aria-invalid={message !== null || undefined}
          aria-describedby={message === null ? `${fieldId}-hint` : `${fieldId}-hint ${fieldId}-error`}
          onChange={(event) => setValue(event.target.value)}
        />
        <p id={`${fieldId}-hint`} className="em-caption em-subtle">
          {t("settings.repos.hint")}
        </p>
        {message !== null && <FormError id={`${fieldId}-error`}>{message}</FormError>}
      </div>
      <div className="em-actions">
        <button type="submit" className="em-button" disabled={pending}>
          {t("settings.repos.save")}
        </button>
        {project.repo !== null && (
          <button type="button" className="em-button em-button--secondary" disabled={pending} onClick={clear}>
            {t("settings.repos.clear")}
          </button>
        )}
        <button type="button" className="em-button em-button--secondary" onClick={onCancel}>
          {t("settings.repos.cancel")}
        </button>
      </div>
    </form>
  );
}

/** Every project with the GitHub repo its webhook deliveries come from, each with an inline editor; one open at a time. */
export function ProjectRepos({ projects }: { projects: SettingsProject[] }) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const setRepo = useSetProjectRepo();
  const cols = [t("settings.cols.project"), t("settings.cols.repo"), t("settings.cols.actions")];

  const show = (id: string | null) => {
    setRepo.reset();
    setOpenId(id);
  };

  return (
    <Block id="settings-repos" title={t("settings.repos.title")} note={t("settings.repos.note")}>
      {projects.length === 0 ? (
        <p className="em-empty">{t("settings.picker.empty")}</p>
      ) : (
        <Table labelledBy="settings-repos" heads={cols}>
          {projects.map((project) => {
            const editing = openId === project.id;
            return (
              <Fragment key={project.id}>
                <tr>
                  <th scope="row" data-label={cols[0]}>
                    {project.name}
                  </th>
                  <td data-label={cols[1]}>{project.repo === null ? <span className="em-muted">{t("settings.repos.none")}</span> : <span className="em-data">{project.repo}</span>}</td>
                  <td data-label={cols[2]}>
                    <div className="em-actions">
                      <button
                        type="button"
                        className="em-button em-button--secondary"
                        aria-label={t("settings.repos.buttonLabel", { name: project.name })}
                        aria-expanded={editing}
                        onClick={() => show(editing ? null : project.id)}
                      >
                        {t("settings.repos.button")}
                      </button>
                    </div>
                  </td>
                </tr>
                {editing && (
                  <tr className="em-panel-row">
                    <td colSpan={cols.length}>
                      <RepoEditor
                        project={project}
                        pending={setRepo.isPending}
                        error={setRepo.error}
                        onSave={(repo) => setRepo.mutate({ slug: project.slug, repo }, { onSuccess: () => setOpenId(null) })}
                        onCancel={() => show(null)}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </Table>
      )}
    </Block>
  );
}
