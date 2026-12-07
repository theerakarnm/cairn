import { useTranslation } from "react-i18next";
import { BoardChrome } from "../board/BoardChrome";
import { BoardContent } from "../board/BoardContent";

export default function BoardPage() {
  const { t } = useTranslation();

  return (
    <BoardChrome>
      <h1 className="m-0 mb-8 text-[clamp(32px,7vw,48px)] leading-[1.25] font-extrabold">{t("board.title")}</h1>
      <BoardContent />
    </BoardChrome>
  );
}
