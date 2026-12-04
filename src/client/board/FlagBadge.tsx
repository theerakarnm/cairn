import { useTranslation } from "react-i18next";

/** A word, not just a colour, so a flagged card reads the same without colour vision. */
export function FlagBadge() {
  const { t } = useTranslation();
  return <span className="mono mb-2 inline-block bg-highlight px-2 text-on-highlight">{t("board.flag")}</span>;
}
