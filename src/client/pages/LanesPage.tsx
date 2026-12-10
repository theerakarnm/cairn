import { useTranslation } from "react-i18next";
import { LanesContent } from "../lanes/LanesContent";
import { AppShell } from "./AppShell";

export default function LanesPage() {
  const { t } = useTranslation();
  return (
    <AppShell title={t("lanes.title")} navTo="/" navLabel={t("lanes.boardLink")}>
      <LanesContent />
    </AppShell>
  );
}
