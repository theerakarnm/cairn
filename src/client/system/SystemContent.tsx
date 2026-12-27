import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { AppHeader } from "../components/AppHeader";
import { PageStatus } from "../project/PageStatus";
import { SystemView } from "./SystemView";
import { useLanes } from "./use-lanes";

/** The system page, or its loading and error state. A failed refresh keeps the page that is already on screen. */
export function SystemContent() {
  const { t } = useTranslation();
  const { data, error, isRefetchError, signedOut, refetch, isFetching, dataUpdatedAt } = useLanes();
  const hasData = data !== undefined && !signedOut;

  return (
    <div className="em" lang="th">
      <AppHeader current="system" updatedAt={hasData ? dataUpdatedAt : undefined} />
      <main className="em-main">
        {hasData ? (
          <>
            {isRefetchError && <FormError>{apiErrorMessage(t, error)}</FormError>}
            <SystemView page={data} />
          </>
        ) : (
          <PageStatus title={t("system.title")} notFoundTitle={t("system.title")} error={error} isFetching={isFetching} retry={() => void refetch()} />
        )}
      </main>
    </div>
  );
}
