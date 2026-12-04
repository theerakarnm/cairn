import { useTranslation } from "react-i18next";
import { SegmentedChoice } from "../components/SegmentedChoice";
import { useBrowserPush } from "./use-browser-push";

/** The owner turns notifications on or off for this device. Where they cannot work, only the reason shows. */
export function PushChoice({ onFailure }: { onFailure: (turningOn: boolean | null) => void }) {
  const { t } = useTranslation();
  const push = useBrowserPush(onFailure);

  const hint = push.support === "needsHomeScreen" ? t("board.pushNeedsHomeScreen") : push.support === "unsupported" ? t("board.pushUnsupported") : push.denied ? t("board.pushDenied") : null;

  return (
    <div className="max-w-[18rem]">
      {hint ? (
        <>
          <p className="mono m-0 mb-2.5 p-0">{t("board.pushLegend")}</p>
          {/* As tall as the segmented row, so the header labels stay on one line. */}
          <p className="m-0 flex min-h-12 items-center text-sm">{hint}</p>
        </>
      ) : (
        <SegmentedChoice
          legend={t("board.pushLegend")}
          name="push"
          className="mb-0"
          options={[
            { value: "on", label: t("board.pushOn") },
            { value: "off", label: t("board.pushOff") },
          ]}
          value={push.on ? "on" : "off"}
          onChange={(value) => {
            // Not `disabled`: that would drop keyboard focus. The controlled group keeps showing the wanted state.
            if (push.changing) return;
            onFailure(null);
            push.turn(value === "on");
          }}
        />
      )}
    </div>
  );
}
