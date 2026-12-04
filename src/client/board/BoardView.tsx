import { useTranslation } from "react-i18next";
import type { Board } from "../../worker/board/shape-board";
import { DoneList } from "./DoneList";
import { FlaggedSection } from "./FlaggedSection";
import { ProjectSection } from "./ProjectSection";

export function BoardView({ board }: { board: Board }) {
  const { t } = useTranslation();
  if (board.projects.length === 0) return <p className="muted m-0">{t("board.empty")}</p>;

  return (
    <>
      <FlaggedSection cards={board.flagged} />
      {board.projects.map((project) => (
        <ProjectSection key={project.id} project={project} />
      ))}
      <DoneList entries={board.done} total={board.doneTotal} />
    </>
  );
}
