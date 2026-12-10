import { useTranslation } from "react-i18next";
import { BoardContent } from "../board/BoardContent";
import { AppShell } from "./AppShell";

export default function BoardPage() {
  const { t } = useTranslation();
  return (
    <AppShell title={t("board.title")} navTo="/lanes" navLabel={t("board.lanesLink")}>
      <BoardContent />
    </AppShell>
  );
}
