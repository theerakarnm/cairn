import { useTranslation } from "react-i18next";
import type { WriterTokenList } from "../../shared/schemas/writer-tokens";
import { IssueTokenForm } from "./IssueTokenForm";
import { ProjectRepos } from "./ProjectRepos";
import { ActiveTokens, RevokedTokens } from "./TokenTables";

/** The writer tokens (issue a new one, then the active and the revoked ones), then each project's GitHub repo. */
export function SettingsView({ list }: { list: WriterTokenList }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="em-title">
        <h1 className="em-heading-l em-heading-page">{t("settings.title")}</h1>
        <p className="em-muted em-subtitle">{t("settings.subtitle")}</p>
      </div>
      <div className="em-settings">
        <IssueTokenForm projects={list.projects} />
        <ActiveTokens list={list} />
        <RevokedTokens list={list} />
        <ProjectRepos projects={list.projects} />
      </div>
    </>
  );
}
