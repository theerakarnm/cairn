import { useTranslation } from "react-i18next";
import { useBrowserPush } from "./use-browser-push";

/** The owner turns notifications on or off for this device. Where they cannot work, only the reason shows. */
export function PushChoice({ onFailure }: { onFailure: (turningOn: boolean | null) => void }) {
  const { t } = useTranslation();
  const push = useBrowserPush(onFailure);

  const hint = push.support === "needsHomeScreen" ? t("header.pushNeedsHomeScreen") : push.support === "unsupported" ? t("header.pushUnsupported") : push.denied ? t("header.pushDenied") : null;
  if (hint) return <span className="em-caption em-subtle em-push-hint">{hint}</span>;

  return (
    <button
      type="button"
      className={`em-push ${push.on ? "em-push--on" : ""}`}
      title={push.on ? t("header.pushTurnOff") : t("header.pushTurnOn")}
      onClick={() => {
        // Not `disabled`: that would drop keyboard focus. The button keeps showing the wanted state.
        if (push.changing) return;
        onFailure(null);
        push.turn(!push.on);
      }}
    >
      <span className="em-dot" aria-hidden="true" />
      {push.on ? t("header.pushOn") : t("header.pushOff")}
    </button>
  );
}
