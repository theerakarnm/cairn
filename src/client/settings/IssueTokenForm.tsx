import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { issueWriterTokenSchema, type WriterTokenProject } from "../../shared/schemas/writer-tokens";
import { isBoundRole, WRITER_ROLES, WRITER_TOKEN_NAME_PATTERN, type WriterRole } from "../../shared/writer-roles";
import { apiErrorMessage } from "../api/error-message";
import { ApiRequestError } from "../api/request-error";
import { FormError } from "../auth/FormError";
import { Block } from "../components/TableBlock";
import { type IssuedToken, IssuedTokenPanel } from "./IssuedTokenPanel";
import { ProjectPicker } from "./ProjectPicker";
import { ROLE_LABELS } from "./role-labels";
import { useIssueWriterToken } from "./use-writer-tokens";

// The narrowest role: a slip leaves a token that sees too little, never one that sees every project.
const DEFAULT_ROLE: WriterRole = "engineer";

// The server answers 409 only for a name an active token already uses, so say that instead of the generic conflict.
function issueErrorMessage(t: TFunction, error: unknown) {
  if (error instanceof ApiRequestError && error.code === "CONFLICT") return t("settings.issue.nameTaken");
  return apiErrorMessage(t, error);
}

/** The form that issues a writer token, and the one-time panel with the new token. */
export function IssueTokenForm({ projects }: { projects: WriterTokenProject[] }) {
  const { t } = useTranslation();
  const issue = useIssueWriterToken();
  const [name, setName] = useState("");
  const [role, setRole] = useState<WriterRole>(DEFAULT_ROLE);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [refused, setRefused] = useState(false);
  const [issued, setIssued] = useState<IssuedToken | null>(null);
  const bound = isBoundRole(role);
  const nameInvalid = submitted && !WRITER_TOKEN_NAME_PATTERN.test(name);

  const changeRole = (value: string) => {
    const next = WRITER_ROLES.find((candidate) => candidate === value) ?? DEFAULT_ROLE;
    setRole(next);
    // A front desk or BA token sees every project; projects ticked for another role must not ride along.
    if (!isBoundRole(next)) setProjectIds([]);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Clear the last answer first so a stale conflict does not sit beside the new name error.
    issue.reset();
    setSubmitted(true);
    const parsed = issueWriterTokenSchema.safeParse({ name, role, projectIds: bound ? projectIds : [] });
    setRefused(!parsed.success && WRITER_TOKEN_NAME_PATTERN.test(name));
    if (!parsed.success) return;
    issue.mutate(parsed.data, {
      onSuccess: (result) => {
        setIssued({ name: result.token.name, plainToken: result.plainToken, warning: result.warning });
        setName("");
        setRole(DEFAULT_ROLE);
        setProjectIds([]);
        setSubmitted(false);
      },
    });
  };

  // reset() lets the mutation, which still holds the answer with the token, leave the cache at once (gcTime 0).
  const close = () => {
    setIssued(null);
    issue.reset();
  };

  return (
    <Block id="settings-issue" title={t("settings.issue.title")}>
      {issued !== null && <IssuedTokenPanel issued={issued} onClose={close} />}
      <form className="em-settings-form" noValidate onSubmit={submit}>
        <div className="em-settings-fields">
          <div className="form-field">
            <label htmlFor="settings-token-name" className="em-caption em-muted">
              {t("settings.issue.name")}
            </label>
            <input
              id="settings-token-name"
              className="input"
              autoComplete="off"
              spellCheck={false}
              value={name}
              aria-invalid={nameInvalid || undefined}
              aria-describedby={nameInvalid ? "settings-token-name-hint settings-token-name-error" : "settings-token-name-hint"}
              onChange={(event) => setName(event.target.value)}
            />
            <p id="settings-token-name-hint" className="em-caption em-subtle">
              {t("settings.issue.nameHint")}
            </p>
            {nameInvalid && <FormError id="settings-token-name-error">{t("settings.issue.nameInvalid")}</FormError>}
          </div>
          <label className="em-select">
            <span className="em-caption em-muted">{t("settings.issue.role")}</span>
            <select value={role} onChange={(event) => changeRole(event.target.value)}>
              {WRITER_ROLES.map((option) => (
                <option key={option} value={option}>
                  {t(ROLE_LABELS[option])}
                </option>
              ))}
            </select>
          </label>
        </div>
        {bound && <ProjectPicker legend={t("settings.picker.legend")} projects={projects} selected={projectIds} onChange={setProjectIds} />}
        {refused && <FormError>{t("errors.api.VALIDATION_ERROR")}</FormError>}
        {issue.isError && <FormError>{issueErrorMessage(t, issue.error)}</FormError>}
        <div>
          <button type="submit" className="em-button" disabled={issue.isPending}>
            {t("settings.issue.submit")}
          </button>
        </div>
      </form>
    </Block>
  );
}
