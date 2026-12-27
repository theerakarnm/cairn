import { type FormEvent, Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WriterTokenList, WriterTokenProject, WriterTokenView } from "../../shared/schemas/writer-tokens";
import { isBoundRole } from "../../shared/writer-roles";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { Block, Table } from "../components/TableBlock";
import { formatFinishedAt } from "../lib/format-date";
import { Badge } from "../project/Badges";
import { ProjectPicker } from "./ProjectPicker";
import { ROLE_LABELS } from "./role-labels";
import { useRevokeWriterToken, useSetWriterTokenProjects } from "./use-writer-tokens";

type Open = { id: string; kind: "edit" | "revoke" };

function ProjectsCell({ token }: { token: WriterTokenView }) {
  const { t } = useTranslation();
  if (token.projects === "all") return t("settings.allProjects");
  if (token.projects.length === 0) return <Badge tone="warning">{t("settings.noProjects")}</Badge>;
  return token.projects.map((project) => project.name).join(", ");
}

type EditorProps = { token: WriterTokenView; projects: WriterTokenProject[]; pending: boolean; error: Error | null; onSave: (projectIds: string[]) => void; onCancel: () => void };

function ProjectsEditor({ token, projects, pending, error, onSave, onCancel }: EditorProps) {
  const { t } = useTranslation();
  // Seeded once, when it opens: a background refetch must not wipe the owner's ticks.
  const [selected, setSelected] = useState(() => (token.projects === "all" ? [] : token.projects.map((project) => project.id)));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave(selected);
  };

  return (
    <form className="em-inline-panel" onSubmit={submit}>
      <ProjectPicker legend={t("settings.edit.legend", { name: token.name })} projects={projects} selected={selected} onChange={setSelected} />
      {error && <FormError>{apiErrorMessage(t, error)}</FormError>}
      <div className="em-actions">
        <button type="submit" className="em-button" disabled={pending}>
          {t("settings.edit.save")}
        </button>
        <button type="button" className="em-button em-button--secondary" onClick={onCancel}>
          {t("settings.edit.cancel")}
        </button>
      </div>
    </form>
  );
}

type ConfirmProps = { token: WriterTokenView; pending: boolean; error: Error | null; onConfirm: () => void; onCancel: () => void };

function RevokeConfirm({ token, pending, error, onConfirm, onCancel }: ConfirmProps) {
  const { t } = useTranslation();
  const headingId = `settings-revoke-${token.id}`;
  return (
    <section className="em-inline-panel" aria-labelledby={headingId}>
      <p id={headingId} className="em-strong">
        {t("settings.revoke.confirm", { name: token.name })}
      </p>
      <p className="em-caption em-muted">{t("settings.revoke.note")}</p>
      {error && <FormError>{apiErrorMessage(t, error)}</FormError>}
      <div className="em-actions">
        <button type="button" className="em-button em-button--secondary" onClick={onCancel}>
          {t("settings.revoke.cancel")}
        </button>
        <button type="button" className="em-button" disabled={pending} onClick={onConfirm}>
          {t("settings.revoke.submit")}
        </button>
      </div>
    </section>
  );
}

/** The active tokens, each with its inline project editor and revoke confirm; one of them open at a time. */
export function ActiveTokens({ list }: { list: WriterTokenList }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Open | null>(null);
  const setProjects = useSetWriterTokenProjects();
  const revoke = useRevokeWriterToken();
  const cols = [t("settings.cols.name"), t("settings.cols.role"), t("settings.cols.projects"), t("settings.cols.created"), t("settings.cols.actions")];

  const show = (next: Open | null) => {
    setProjects.reset();
    revoke.reset();
    setOpen(next);
  };
  const toggle = (id: string, kind: Open["kind"]) => show(open?.id === id && open.kind === kind ? null : { id, kind });

  // After a 404 or 409 the refresh can drop the row, and its error with it, so the block shows that error instead.
  const openError = open === null ? null : open.kind === "edit" ? setProjects.error : revoke.error;
  const orphanError = open !== null && !list.active.some((token) => token.id === open.id) ? openError : null;

  return (
    <Block id="settings-active" title={t("settings.active.title")} count={list.active.length}>
      {orphanError && <FormError>{apiErrorMessage(t, orphanError)}</FormError>}
      {list.active.length === 0 ? (
        <p className="em-empty">{t("settings.active.empty")}</p>
      ) : (
        <Table labelledBy="settings-active" heads={cols}>
          {list.active.map((token) => {
            const editing = open?.id === token.id && open.kind === "edit";
            const confirming = open?.id === token.id && open.kind === "revoke";
            return (
              <Fragment key={token.id}>
                <tr>
                  <th scope="row" data-label={cols[0]}>
                    <span className="em-data">{token.name}</span>
                  </th>
                  <td data-label={cols[1]}>{t(ROLE_LABELS[token.role])}</td>
                  <td data-label={cols[2]}>
                    <ProjectsCell token={token} />
                  </td>
                  <td data-label={cols[3]}>{formatFinishedAt(token.createdAt)}</td>
                  <td data-label={cols[4]}>
                    <div className="em-actions">
                      {isBoundRole(token.role) && (
                        <button
                          type="button"
                          className="em-button em-button--secondary"
                          aria-label={t("settings.edit.buttonLabel", { name: token.name })}
                          aria-expanded={editing}
                          onClick={() => toggle(token.id, "edit")}
                        >
                          {t("settings.edit.button")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="em-button em-button--secondary"
                        aria-label={t("settings.revoke.buttonLabel", { name: token.name })}
                        aria-expanded={confirming}
                        onClick={() => toggle(token.id, "revoke")}
                      >
                        {t("settings.revoke.button")}
                      </button>
                    </div>
                  </td>
                </tr>
                {(editing || confirming) && (
                  <tr className="em-panel-row">
                    <td colSpan={cols.length}>
                      {editing ? (
                        <ProjectsEditor
                          key={token.id}
                          token={token}
                          projects={list.projects}
                          pending={setProjects.isPending}
                          error={setProjects.error}
                          onSave={(projectIds) => setProjects.mutate({ id: token.id, projectIds }, { onSuccess: () => setOpen(null) })}
                          onCancel={() => show(null)}
                        />
                      ) : (
                        <RevokeConfirm
                          token={token}
                          pending={revoke.isPending}
                          error={revoke.error}
                          onConfirm={() => revoke.mutate(token.id, { onSuccess: () => setOpen(null) })}
                          onCancel={() => show(null)}
                        />
                      )}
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

export function RevokedTokens({ list }: { list: WriterTokenList }) {
  const { t } = useTranslation();
  const cols = [t("settings.cols.name"), t("settings.cols.role"), t("settings.cols.revoked")];
  return (
    <Block id="settings-revoked" title={t("settings.revoked.title")} count={list.revoked.length}>
      {list.revoked.length === 0 ? (
        <p className="em-empty">{t("settings.revoked.empty")}</p>
      ) : (
        <Table labelledBy="settings-revoked" heads={cols}>
          {list.revoked.map((token) => (
            <tr key={token.id}>
              <th scope="row" data-label={cols[0]}>
                <span className="em-data">{token.name}</span>
              </th>
              <td data-label={cols[1]}>{t(ROLE_LABELS[token.role])}</td>
              <td data-label={cols[2]}>{token.revokedAt === null ? "-" : formatFinishedAt(token.revokedAt)}</td>
            </tr>
          ))}
        </Table>
      )}
    </Block>
  );
}
