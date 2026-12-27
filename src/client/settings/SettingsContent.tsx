import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { AppHeader } from "../components/AppHeader";
import { PageStatus } from "../project/PageStatus";
import { SettingsView } from "./SettingsView";
import { useWriterTokens } from "./use-writer-tokens";

/** The settings page, or its loading and error state. A failed refresh keeps the page that is already on screen. */
export function SettingsContent() {
  const { t } = useTranslation();
  const { data, error, isRefetchError, signedOut, refetch, isFetching } = useWriterTokens();
  const hasData = data !== undefined && !signedOut;

  return (
    <div className="em" lang="th">
      <AppHeader current="settings" />
      <main className="em-main">
        {hasData ? (
          <>
            {isRefetchError && <FormError>{apiErrorMessage(t, error)}</FormError>}
            <SettingsView list={data} />
          </>
        ) : (
          <PageStatus title={t("settings.title")} notFoundTitle={t("settings.title")} error={error} isFetching={isFetching} retry={() => void refetch()} />
        )}
      </main>
    </div>
  );
}
