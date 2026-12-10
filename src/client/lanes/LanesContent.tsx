import { useTranslation } from "react-i18next";
import { apiErrorMessage } from "../api/error-message";
import { FormError } from "../auth/FormError";
import { LanesView } from "./LanesView";
import { useLanes } from "./use-lanes";

/** The lanes page, or its loading and error state. A failed refresh keeps the page that is already on screen. */
export function LanesContent() {
  const { t } = useTranslation();
  const { data, error, isRefetchError, signedOut, refetch, isFetching } = useLanes();

  if (data && !signedOut) {
    return (
      <>
        {isRefetchError && (
          <div className="mb-6">
            <FormError>{apiErrorMessage(t, error)}</FormError>
          </div>
        )}
        <LanesView page={data} />
      </>
    );
  }
  // A 401 also lands here: the sign-in guard takes over once the session check settles, and if that check fails the user still gets a retry.
  if (error) {
    return (
      <div>
        <FormError>{apiErrorMessage(t, error)}</FormError>
        <button type="button" className="btn btn-outline mt-4" disabled={isFetching} onClick={() => void refetch()}>
          {t("lanes.retry")}
        </button>
      </div>
    );
  }
  return (
    <p role="status" className="muted m-0">
      {t("lanes.loading")}
    </p>
  );
}
