import { useTranslation } from "react-i18next";
import type { WriterTokenProject } from "../../shared/schemas/writer-tokens";

type Props = {
  legend: string;
  /** Every project on the board, in the order the list gives them. */
  projects: WriterTokenProject[];
  selected: string[];
  onChange: (projectIds: string[]) => void;
};

/** Checkboxes for the projects of a coordinator or engineer token. An empty choice is allowed, with a warning. */
export function ProjectPicker({ legend, projects, selected, onChange }: Props) {
  const { t } = useTranslation();

  // The ids keep the list's order, so the body sent does not depend on the order of the clicks.
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    onChange(projects.filter((project) => next.has(project.id)).map((project) => project.id));
  };

  return (
    <fieldset className="em-fieldset em-picker">
      <legend className="em-caption em-muted">{legend}</legend>
      {projects.length === 0 ? (
        <p className="em-caption em-subtle">{t("settings.picker.empty")}</p>
      ) : (
        <div className="em-picker-list">
          {projects.map((project) => (
            <label key={project.id} className="em-check">
              <input type="checkbox" checked={selected.includes(project.id)} onChange={(event) => toggle(project.id, event.target.checked)} />
              <span>{project.name}</span>
            </label>
          ))}
        </div>
      )}
      {selected.length === 0 && <p className="em-warning-note">{t("settings.unboundWarning")}</p>}
    </fieldset>
  );
}
