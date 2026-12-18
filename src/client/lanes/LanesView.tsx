import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { Banner, DeletableLane, LanesPage, PausedLane, StaleLane } from "../../worker/board/shape-lanes";
import { WAITING_LINK } from "../overview/waiting-anchor";
import { formatFinishedAt } from "../lib/format-date";

const ITEM = "min-w-0 border border-rule p-3";
const LINE = "muted wrap-anywhere m-0 text-sm";

function BannerView({ banner }: { banner: Banner }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="lanes-banner" className="mb-10 border-2 border-rule p-4">
      <h2 id="lanes-banner" className="wrap-anywhere m-0 text-2xl font-extrabold">
        {banner.kind === "free" && t("lanes.banner.free")}
        {banner.kind === "blocked" && t("lanes.banner.blocked", { time: formatFinishedAt(banner.resumeAfter) })}
        {banner.kind === "running" && t("lanes.banner.running", { lane: banner.laneName })}
      </h2>
      {banner.kind === "running" && (
        <div className="mt-2">
          <p className={LINE}>{t("lanes.banner.project", { name: banner.projectName })}</p>
          <p className={LINE}>{t("lanes.banner.repo", { repo: banner.repo ?? t("lanes.noRepo") })}</p>
          <p className={LINE}>{t("lanes.banner.path", { path: banner.worktreePath ?? t("lanes.noPath") })}</p>
          <p className={LINE}>{t("lanes.banner.leaseEnds", { time: formatFinishedAt(banner.leaseExpiresAt) })}</p>
        </div>
      )}
    </section>
  );
}

function Group({ id, title, empty, count, children }: { id: string; title: string; empty: string; count: number; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mb-10">
      <h2 id={id} className="m-0 mb-4 border-b-2 border-rule pb-2 text-2xl font-extrabold">
        {title}
      </h2>
      {count === 0 ? <p className="muted m-0">{empty}</p> : <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">{children}</ul>}
    </section>
  );
}

function LaneHead({ lane }: { lane: { laneName: string; projectName: string; repo: string | null } }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="wrap-anywhere m-0 font-semibold">{t("lanes.laneName", { name: lane.laneName })}</p>
      <p className={LINE}>{lane.projectName}</p>
      <p className={LINE}>{lane.repo ?? t("lanes.noRepo")}</p>
    </>
  );
}

function PausedItem({ lane }: { lane: PausedLane }) {
  const { t } = useTranslation();
  return (
    <li className={ITEM}>
      <LaneHead lane={lane} />
      <p className={LINE}>{lane.lastCheckpointAt === null ? t("lanes.noCheckpoint") : t("lanes.checkpointAt", { time: formatFinishedAt(lane.lastCheckpointAt) })}</p>
      {lane.firstNoteLine !== null && <p className="wrap-anywhere m-0 text-sm">{lane.firstNoteLine}</p>}
      <p className={LINE}>{lane.resumeAfter === null ? t("lanes.resumeUnknown") : t("lanes.resumeAt", { time: formatFinishedAt(lane.resumeAfter) })}</p>
    </li>
  );
}

function DeletableItem({ lane }: { lane: DeletableLane }) {
  const { t } = useTranslation();
  return (
    <li className={ITEM}>
      <LaneHead lane={lane} />
      <p className={LINE}>{t("lanes.banner.path", { path: lane.worktreePath })}</p>
      <p className={LINE}>{t(`lanes.outcome.${lane.outcome}`)}</p>
      <p className={LINE}>{t("lanes.closedAt", { time: formatFinishedAt(lane.closedAt) })}</p>
    </li>
  );
}

function StaleItem({ lane }: { lane: StaleLane }) {
  const { t } = useTranslation();
  return (
    <li className={ITEM}>
      <LaneHead lane={lane} />
      <p className={LINE}>{t("lanes.banner.path", { path: lane.worktreePath ?? t("lanes.noPath") })}</p>
      <p className="wrap-anywhere m-0 text-sm">{t(`lanes.reason.${lane.reason}`)}</p>
      <p className={LINE}>{lane.lastCheckpointAt === null ? t("lanes.noCheckpoint") : t("lanes.checkpointAt", { time: formatFinishedAt(lane.lastCheckpointAt) })}</p>
      {lane.unpushedCommits !== null && <p className={LINE}>{t("lanes.unpushed", { count: lane.unpushedCommits })}</p>}
    </li>
  );
}

/** The run lock, a link to what waits on the owner, then the paused, deletable and stale lanes. */
export function LanesView({ page }: { page: LanesPage }) {
  const { t } = useTranslation();
  return (
    <>
      <BannerView banner={page.banner} />
      <p className="mb-10 mt-0">
        <Link to={WAITING_LINK} className="inline-flex min-h-11 items-center">
          {t("lanes.waitingLink")}
        </Link>
      </p>
      <Group id="lanes-paused" title={t("lanes.pausedTitle", { count: page.paused.length })} empty={t("lanes.pausedEmpty")} count={page.paused.length}>
        {page.paused.map((lane) => (
          <PausedItem key={lane.laneId} lane={lane} />
        ))}
      </Group>
      <Group id="lanes-deletable" title={t("lanes.deletableTitle", { count: page.deletable.length })} empty={t("lanes.deletableEmpty")} count={page.deletable.length}>
        {page.deletable.map((lane) => (
          <DeletableItem key={lane.laneId} lane={lane} />
        ))}
      </Group>
      <Group id="lanes-stale" title={t("lanes.staleTitle", { count: page.stale.length })} empty={t("lanes.staleEmpty")} count={page.stale.length}>
        {page.stale.map((lane) => (
          <StaleItem key={lane.laneId} lane={lane} />
        ))}
      </Group>
    </>
  );
}
