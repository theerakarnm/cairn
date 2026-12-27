import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FormError } from "../auth/FormError";

export type IssuedToken = { name: string; plainToken: string; warning: "unbound" | null };

/** Shows a new token once. It lives only in this panel's props: closing the panel is the last time anyone sees it. */
export function IssuedTokenPanel({ issued, onClose }: { issued: IssuedToken; onClose: () => void }) {
  const { t } = useTranslation();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const field = useRef<HTMLTextAreaElement>(null);

  // Selected at once, so the owner can still copy by hand where the clipboard API is refused.
  useEffect(() => field.current?.select(), []);

  const copyToken = () => {
    setCopy("idle");
    // navigator.clipboard is missing outside a secure context; the throw then counts as a failed copy.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(issued.plainToken))
      .then(
        () => setCopy("copied"),
        () => setCopy("failed"),
      );
  };

  return (
    <section aria-labelledby="settings-issued" className="em-token-panel">
      <h2 id="settings-issued" className="em-heading-s em-thai">
        {t("settings.issued.title", { name: issued.name })}
      </h2>
      <p className="em-caption em-strong">{t("settings.issued.once")}</p>
      {issued.warning === "unbound" && <p className="em-warning-note">{t("settings.unboundWarning")}</p>}
      <div className="form-field">
        <label htmlFor="settings-issued-token" className="em-caption em-muted">
          {t("settings.issued.label")}
        </label>
        <div className="em-token-field">
          <textarea
            ref={field}
            id="settings-issued-token"
            className="input em-data"
            readOnly
            autoComplete="off"
            spellCheck={false}
            value={issued.plainToken}
            rows={2}
          />
          <button type="button" className="em-button em-button--secondary" onClick={copyToken}>
            {t("settings.issued.copy")}
          </button>
        </div>
      </div>
      <p className="em-caption" aria-live="polite">
        {copy === "copied" ? t("settings.issued.copied") : ""}
      </p>
      {copy === "failed" && <FormError>{t("settings.issued.copyFailed")}</FormError>}
      <div>
        <button type="button" className="em-button" onClick={onClose}>
          {t("settings.issued.done")}
        </button>
      </div>
    </section>
  );
}
