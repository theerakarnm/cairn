import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import type { Board } from "../../worker/board/shape-board";
import { DoneList } from "./DoneList";
import { FlaggedSection } from "./FlaggedSection";
import { ProjectSection } from "./ProjectSection";
import { useNow } from "./use-now";

/** Scrolls to the section a link such as "/#board-flagged" points at; the board only mounts this once its data is on screen. */
function useScrollToHash() {
  const { hash } = useLocation();
  useEffect(() => {
    if (hash.length <= 1) return;
    const heading = document.getElementById(hash.slice(1));
    // The section, not its heading, so the box border and title stay in view.
    (heading?.closest("section") ?? heading)?.scrollIntoView();
  }, [hash]);
}

export function BoardView({ board }: { board: Board }) {
  const { t } = useTranslation();
  const now = useNow();
  useScrollToHash();
  if (board.projects.length === 0) return <p className="muted m-0">{t("board.empty")}</p>;

  return (
    <>
      <FlaggedSection cards={board.flagged} />
      {board.projects.map((project) => (
        <ProjectSection key={project.id} project={project} now={now} />
      ))}
      <DoneList entries={board.done} total={board.doneTotal} />
    </>
  );
}
