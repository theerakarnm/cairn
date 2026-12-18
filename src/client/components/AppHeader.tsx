import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { apiErrorMessage } from "../api/error-message";
import { signOut } from "../auth/auth-api";
import { FormError } from "../auth/FormError";
import { meQuery } from "../auth/use-me";
import { formatClock } from "../lib/format-date";
import { PushChoice } from "../push/PushChoice";

export type HeaderTab = "overview" | "project" | "system" | "settings";

type Props = {
  current: HeaderTab;
  /** The project's page; without it the projects tab is shown but cannot be followed. */
  projectPath?: string;
  /** When the page's data last arrived, in epoch ms. */
  updatedAt?: number;
};

function Tab({ to, current, children }: { to: string; current: boolean; children: string }) {
  return (
    <Link to={to} className="em-tab" aria-current={current ? "page" : undefined}>
      {children}
    </Link>
  );
}

/** The top bar of every signed-in page: brand, the four tabs, then the update time, push and sign-out. */
export function AppHeader({ current, projectPath, updatedAt }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [pushFailedTurningOn, setPushFailedTurningOn] = useState<boolean | null>(null);

  const signOutMutation = useMutation({
    mutationFn: signOut,
    // Once /api/me sees no session, the route guard moves on to Login.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: meQuery.queryKey }),
  });

  return (
    <>
      <header className="em-header">
        <Link to="/" className="em-brand">
          {t("app.name")}
        </Link>
        <nav aria-label={t("projectShell.navLabel")} className="em-tabs">
          <Tab to="/" current={current === "overview"}>
            {t("projectShell.overview")}
          </Tab>
          {projectPath === undefined ? (
            <span className="em-tab em-tab--disabled" aria-disabled="true">
              {t("projectShell.projects")}
            </span>
          ) : (
            <Tab to={projectPath} current={current === "project"}>
              {t("projectShell.projects")}
            </Tab>
          )}
          <Tab to="/lanes" current={current === "system"}>
            {t("projectShell.system")}
          </Tab>
          <Tab to="/settings" current={current === "settings"}>
            {t("projectShell.settings")}
          </Tab>
        </nav>
        <span className="em-grow" />
        <div className="em-header-tools">
          {updatedAt !== undefined && <span className="em-caption em-subtle">{t("header.updatedAt", { time: formatClock(updatedAt) })}</span>}
          <PushChoice onFailure={setPushFailedTurningOn} />
          <button type="button" className="em-button em-button--secondary" disabled={signOutMutation.isPending} onClick={() => signOutMutation.mutate()}>
            {t("header.signOut")}
          </button>
        </div>
      </header>
      {(signOutMutation.isError || pushFailedTurningOn !== null) && (
        <div className="em-header-errors">
          {signOutMutation.isError && <FormError>{apiErrorMessage(t, signOutMutation.error)}</FormError>}
          {pushFailedTurningOn !== null && <FormError>{pushFailedTurningOn ? t("header.pushTurnOnFailed") : t("header.pushTurnOffFailed")}</FormError>}
        </div>
      )}
    </>
  );
}
