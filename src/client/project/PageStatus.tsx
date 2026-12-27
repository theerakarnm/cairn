import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { apiErrorMessage } from "../api/error-message";
import { ApiRequestError } from "../api/request-error";
import { FormError } from "../auth/FormError";

type Props = { title: string; notFoundTitle: string; error: unknown; isFetching: boolean; retry: () => void };

function isNotFound(error: unknown) {
  return error instanceof ApiRequestError && error.status === 404;
}

/** A page that is not on screen yet: not found, failed with a retry, or loading. */
export function PageStatus({ title, notFoundTitle, error, isFetching, retry }: Props) {
  const { t } = useTranslation();
  if (isNotFound(error)) {
    return (
      <div className="em-stack">
        <h1 className="em-heading-l">{notFoundTitle}</h1>
        <p className="em-caption em-muted">{t("projectShell.notFoundHint")}</p>
        <p className="em-caption">
          <Link to="/" className="em-link">
            {t("projectShell.backToOverview")}
          </Link>
        </p>
      </div>
    );
  }
  // A 401 also lands here: the sign-in guard takes over once the session check settles.
  if (error) {
    return (
      <div className="em-stack">
        <h1 className="em-heading-l">{title}</h1>
        <FormError>{apiErrorMessage(t, error)}</FormError>
        <div>
          <button type="button" className="em-button" disabled={isFetching} onClick={retry}>
            {t("projectShell.retry")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="em-stack">
      <h1 className="em-heading-l">{title}</h1>
      <p role="status" className="em-caption em-muted">
        {t("projectShell.loading")}
      </p>
    </div>
  );
}
