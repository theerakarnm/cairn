import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { AppHeader } from "../components/AppHeader";
import { PageStatus } from "../project/PageStatus";
import { OverviewView } from "./OverviewView";
import { useOverview } from "./use-overview";

/** The overview page, or its loading and error state. A failed refresh keeps the page that is already on screen. */
export function OverviewContent() {
  const { t } = useTranslation();
  const { data, error, isRefetchError, signedOut, refetch, isFetching, dataUpdatedAt } = useOverview();
  const hasData = data !== undefined && !signedOut;

  return (
    <div className="em" lang="th">
      <AppHeader current="overview" updatedAt={hasData ? dataUpdatedAt : undefined} />
      <main className="em-main">
        {hasData ? (
          <>
            {isRefetchError && <FormError>{apiErrorMessage(t, error)}</FormError>}
            <OverviewView overview={data} />
          </>
        ) : (
          <PageStatus title={t("overview.title")} notFoundTitle={t("overview.title")} error={error} isFetching={isFetching} retry={() => void refetch()} />
        )}
      </main>
    </div>
  );
}
