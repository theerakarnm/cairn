import { useTranslation } from "react-i18next";
import type { Banner } from "../../worker/board/shape-lanes";
import { formatClock } from "../lib/format-date";

function Stat({ value, unit, label }: { value: string; unit?: string; label: string }) {
  return (
    <div>
      <span className="em-stat">
        {value}
        {unit !== undefined && <span className="em-stat-unit"> {unit}</span>}
      </span>
      <span className="em-caption em-night-muted">{label}</span>
    </div>
  );
}

/** The run lock on the dark panel: who holds it, how long it lasts, and what the usage limit blocks. */
export function LockPanel({ banner, pausedCount, now }: { banner: Banner; pausedCount: number; now: number }) {
  const { t } = useTranslation();
  const minutesLeft = banner.kind === "running" ? Math.max(0, Math.ceil((banner.leaseExpiresAt - now) / 60_000)) : null;
  return (
    <section aria-label={t("system.lock.label")} className="em-night">
      <div className="em-night-lead">
        <span className="em-caption em-night-muted">{t("system.lock.title")}</span>
        {banner.kind === "free" && <p className="em-heading-m em-thai">{t("system.lock.free")}</p>}
        {banner.kind === "blocked" && <p className="em-heading-m em-thai">{t("system.lock.blocked", { time: formatClock(banner.resumeAfter) })}</p>}
        {banner.kind === "running" && (
          <>
            <p className="em-heading-m em-thai">{t("system.lock.running", { lane: banner.laneName })}</p>
            <p className="em-caption em-night-muted">
              {t("system.lock.meta", {
                project: banner.projectName,
                repo: banner.repo ?? t("system.lock.noRepo"),
                start: banner.startedAt === null ? "-" : formatClock(banner.startedAt),
                model: banner.model ?? "-",
              })}
            </p>
          </>
        )}
      </div>
      <div className="em-night-stats">
        <Stat value={minutesLeft === null ? "-" : String(minutesLeft)} unit={minutesLeft === null ? undefined : t("system.lock.minutes")} label={t("system.lock.untilExpiry")} />
        <Stat value={String(pausedCount)} label={t("system.lock.pausedLanes")} />
        <Stat value={banner.kind === "blocked" ? formatClock(banner.resumeAfter) : "-"} label={t("system.lock.limitReset")} />
      </div>
    </section>
  );
}
