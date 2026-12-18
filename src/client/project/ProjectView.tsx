import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import type { Feature, LaneSummary, ProjectCounts, ProjectPage, WaitingCard } from "../../worker/board/shape-project";
import { useNow } from "../lib/use-now";
import { WAITING_LINK } from "../overview/waiting-anchor";
import { agoText, LaneKeyLabel, LaneStateBadge, ProgressBar, StaleBadge, WaitingPill } from "./Badges";
import { lanePath } from "./paths";

const TABS = ["features", "lanes", "done"] as const;
type Tab = (typeof TABS)[number];

function tabOf(value: string | null): Tab {
  return TABS.find((tab) => tab === value) ?? "features";
}

function laneCount(page: ProjectPage) {
  return page.features.reduce((sum, feature) => sum + feature.lanes.length, page.unfiledLanes.length);
}

function Meta({ page }: { page: ProjectPage }) {
  const { t } = useTranslation();
  const now = useNow();
  const repos = page.repos.length === 0 ? t("projectPage.noRepo") : page.repos.join(", ");
  return (
    <p className="em-meta em-caption em-muted">
      <span className={page.repos.length === 0 ? undefined : "em-data"}>{repos}</span>
      <span aria-hidden="true">·</span>
      <span>{t("projectPage.size", { features: page.features.length, lanes: laneCount(page) })}</span>
      {page.lastActivityAt !== null && (
        <>
          <span aria-hidden="true">·</span>
          <span>{t("projectPage.lastActivity", { age: agoText(t, page.lastActivityAt, now) })}</span>
        </>
      )}
    </p>
  );
}

/** The newest flag, and how many there are; a flagged task leads to its lane. */
function WaitingCallout({ projectSlug, waiting }: { projectSlug: string; waiting: readonly WaitingCard[] }) {
  const { t } = useTranslation();
  const [newest] = waiting;
  if (newest === undefined) return null;
  return (
    <Link to={newest.kind === "task" ? lanePath(projectSlug, newest.lane) : WAITING_LINK} className="em-callout">
      <span className="em-dot em-dot--signal" aria-hidden="true" />
      <span className="em-caption">
        <strong>{t("projectPage.waitingCount", { count: waiting.length })}</strong> {newest.reason}
      </span>
      <span aria-hidden="true">→</span>
    </Link>
  );
}

const COUNTS = [
  { key: "queue", label: "projectPage.counts.queue" },
  { key: "spec", label: "projectPage.counts.spec" },
  { key: "inProgress", label: "projectPage.counts.inProgress" },
  { key: "prOpen", label: "projectPage.counts.prOpen" },
] as const satisfies readonly { key: keyof ProjectCounts; label: string }[];

function Stats({ counts }: { counts: ProjectCounts }) {
  const { t } = useTranslation();
  return (
    <ul className="em-stats">
      {COUNTS.map(({ key, label }) => (
        <li key={key} className="em-stat-card">
          <span className="em-stat">{counts[key]}</span>
          <span className="em-caption em-muted">{t(label)}</span>
        </li>
      ))}
    </ul>
  );
}

function Tabs({ current, doneCount }: { current: Tab; doneCount: number }) {
  const { t } = useTranslation();
  const labels: Record<Tab, string> = {
    features: t("projectPage.tabs.features"),
    lanes: t("projectPage.tabs.lanes"),
    done: t("projectPage.tabs.done", { count: doneCount }),
  };
  return (
    <div className="em-tabs-row">
      <nav aria-label={t("projectPage.tabs.label")} className="em-tabs">
        {TABS.map((tab) => (
          <Link key={tab} to={{ search: tab === "features" ? "" : `?tab=${tab}` }} className="em-tab" aria-current={tab === current ? "page" : undefined}>
            {labels[tab]}
          </Link>
        ))}
      </nav>
      <span className="em-grow" />
      {current === "features" && <span className="em-caption em-subtle">{t("projectPage.expandHint")}</span>}
    </div>
  );
}

function LaneRow({ projectSlug, lane, isNested }: { projectSlug: string; lane: LaneSummary; isNested: boolean }) {
  const { t } = useTranslation();
  return (
    <Link to={lanePath(projectSlug, lane)} className={`em-lane-row ${isNested ? "em-lane-row--nested" : ""}`}>
      <span className="em-lane-key">
        <LaneKeyLabel lane={lane} />
      </span>
      <span className="em-lane-name em-body-s">{lane.name}</span>
      <span className="em-lane-tasks em-caption em-muted">{t("projectPage.laneTasks", { done: lane.tasksDone, total: lane.tasksTotal })}</span>
      <span className="em-lane-badge">
        {lane.isStale && <StaleBadge short />}
        {lane.isWaiting ? <WaitingPill /> : <LaneStateBadge state={lane.state} />}
      </span>
    </Link>
  );
}

const COLUMN_SUMMARY = { queue: "projectPage.column.queue", spec: "projectPage.column.spec" } as const;

function FeatureRow({ projectSlug, feature }: { projectSlug: string; feature: Feature }) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(feature.isWaiting);
  const total = feature.lanes.length;
  return (
    <li>
      <button type="button" className="em-feature" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <span className="em-chevron" aria-hidden="true">
          ▸
        </span>
        <span className="em-feature-name">
          <span className="em-heading-s em-thai">{feature.title}</span>
          <span className="em-caption em-subtle">{total === 0 ? t(COLUMN_SUMMARY[feature.column]) : t("projectPage.featureLanes", { count: total })}</span>
        </span>
        <span className="em-feature-progress">
          <ProgressBar done={feature.closedLanes} total={total} />
          <span className="em-caption em-muted">
            <span className="em-data">
              {feature.closedLanes}/{total}
            </span>{" "}
            {t("projectPage.lanesClosed")}
          </span>
        </span>
        <span className="em-feature-flags">
          {feature.hasStale && <StaleBadge />}
          {feature.isWaiting ? <WaitingPill /> : <span className="em-caption em-subtle">{t("projectPage.normal")}</span>}
        </span>
      </button>
      {isOpen &&
        feature.lanes.map((lane) => <LaneRow key={lane.id} projectSlug={projectSlug} lane={lane} isNested />)}
    </li>
  );
}

/** Lanes whose feature is missing, always open, so they stay reachable. */
function UnfiledRow({ projectSlug, lanes }: { projectSlug: string; lanes: readonly LaneSummary[] }) {
  const { t } = useTranslation();
  return (
    <li>
      <div className="em-feature em-feature--static">
        <span className="em-chevron" aria-hidden="true" />
        <span className="em-feature-name">
          <span className="em-heading-s em-thai">{t("projectPage.unfiled")}</span>
          <span className="em-caption em-subtle">{t("projectPage.unfiledHint")}</span>
        </span>
      </div>
      {lanes.map((lane) => (
        <LaneRow key={lane.id} projectSlug={projectSlug} lane={lane} isNested />
      ))}
    </li>
  );
}

function FeatureList({ projectSlug, features, unfiledLanes, empty }: { projectSlug: string; features: readonly Feature[]; unfiledLanes: readonly LaneSummary[]; empty: string }) {
  if (features.length === 0 && unfiledLanes.length === 0) return <p className="em-caption em-muted">{empty}</p>;
  return (
    <ul className="em-card">
      {features.map((feature) => (
        <FeatureRow key={feature.id} projectSlug={projectSlug} feature={feature} />
      ))}
      {unfiledLanes.length > 0 && <UnfiledRow projectSlug={projectSlug} lanes={unfiledLanes} />}
    </ul>
  );
}

function AllLanes({ page }: { page: ProjectPage }) {
  const { t } = useTranslation();
  const lanes = [...page.features.flatMap((feature) => feature.lanes), ...page.unfiledLanes];
  if (lanes.length === 0) return <p className="em-caption em-muted">{t("projectPage.lanesEmpty")}</p>;
  return (
    <ul className="em-card">
      {lanes.map((lane) => (
        <li key={lane.id}>
          <LaneRow projectSlug={page.project.slug} lane={lane} isNested={false} />
        </li>
      ))}
    </ul>
  );
}

/** One project: what waits on the owner, the board counts, then its features, every lane, or the finished features. */
export function ProjectView({ page }: { page: ProjectPage }) {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const tab = tabOf(searchParams.get("tab"));
  const slug = page.project.slug;
  const done = page.features.filter((feature) => feature.isDone);
  return (
    <>
      <div className="em-title-row">
        <div className="em-title">
          <h1 className="em-heading-l">{page.project.name}</h1>
          <Meta page={page} />
        </div>
        <WaitingCallout projectSlug={slug} waiting={page.waiting} />
      </div>
      <Stats counts={page.counts} />
      <Tabs current={tab} doneCount={done.length} />
      {tab === "features" && (
        <FeatureList
          projectSlug={slug}
          features={page.features.filter((feature) => !feature.isDone)}
          unfiledLanes={page.unfiledLanes}
          empty={t("projectPage.featuresEmpty")}
        />
      )}
      {tab === "lanes" && <AllLanes page={page} />}
      {tab === "done" && <FeatureList projectSlug={slug} features={done} unfiledLanes={[]} empty={t("projectPage.doneEmpty")} />}
    </>
  );
}
