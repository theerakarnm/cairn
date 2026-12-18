import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { AppHeader } from "../components/AppHeader";
import { projectPath } from "./paths";

export type Crumb = { label: string; to?: string };

type Props = { projectSlug: string; crumbs: readonly Crumb[]; children: ReactNode };

/** The layout of the project and lane pages: the top tabs, the trail back to the overview, then the page. */
export function ProjectShell({ projectSlug, crumbs, children }: Props) {
  const { t } = useTranslation();
  return (
    <div className="em" lang="th">
      <AppHeader current="project" projectPath={projectPath(projectSlug)} />
      <main className="em-main">
        <nav aria-label={t("projectShell.breadcrumb")} className="em-crumbs em-caption">
          <Link to="/">{t("projectShell.overview")}</Link>
          {crumbs.map((crumb, index) => (
            <CrumbItem key={`${crumb.to ?? ""} ${crumb.label}`} crumb={crumb} isLast={index === crumbs.length - 1} />
          ))}
        </nav>
        {children}
      </main>
    </div>
  );
}

function CrumbItem({ crumb, isLast }: { crumb: Crumb; isLast: boolean }) {
  return (
    <>
      <span aria-hidden="true">/</span>
      {isLast || crumb.to === undefined ? (
        <span className="em-ink" aria-current={isLast ? "page" : undefined}>
          {crumb.label}
        </span>
      ) : (
        <Link to={crumb.to}>{crumb.label}</Link>
      )}
    </>
  );
}
