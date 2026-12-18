import { useTranslation } from "react-i18next";
import type { OverviewProject } from "../../worker/board/shape-overview";
import { DONE_WINDOWS, type DoneWindow, type OverviewFilters, repoOptions } from "./filter-state";

type Props = { filters: OverviewFilters; projects: readonly OverviewProject[]; onChange: (patch: Partial<OverviewFilters>) => void };

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <label className="em-select">
      <span className="em-caption em-muted">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
    </label>
  );
}

/** The search box, the three selects and the attention toggle of the project table. Every change goes to the address. */
export function Filters({ filters, projects, onChange }: Props) {
  const { t } = useTranslation();
  return (
    <fieldset className="em-fieldset em-filters">
      <legend className="em-sr-only">{t("overview.filters.label")}</legend>
      <label className="em-search">
        <span className="em-caption em-muted">{t("overview.filters.search")}</span>
        <input type="search" value={filters.q} placeholder={t("overview.filters.searchPlaceholder")} onChange={(event) => onChange({ q: event.target.value })} />
      </label>
      <Select label={t("overview.filters.project")} value={filters.project} onChange={(project) => onChange({ project })}>
        <option value="">{t("overview.filters.all")}</option>
        {projects.map((project) => (
          <option key={project.slug} value={project.slug}>
            {project.name}
          </option>
        ))}
      </Select>
      <Select label={t("overview.filters.repo")} value={filters.repo} onChange={(repo) => onChange({ repo })}>
        <option value="">{t("overview.filters.all")}</option>
        {repoOptions(projects).map((repo) => (
          <option key={repo} value={repo}>
            {repo}
          </option>
        ))}
      </Select>
      <Select label={t("overview.filters.done")} value={String(filters.done)} onChange={(days) => onChange({ done: Number(days) as DoneWindow })}>
        {DONE_WINDOWS.map((days) => (
          <option key={days} value={days}>
            {t("overview.filters.doneOption", { days })}
          </option>
        ))}
      </Select>
      <span className="em-grow" />
      <button type="button" aria-pressed={filters.focus} className={`em-chip ${filters.focus ? "em-chip--on" : ""}`} onClick={() => onChange({ focus: !filters.focus })}>
        {t("overview.filters.focus")}
      </button>
    </fieldset>
  );
}
