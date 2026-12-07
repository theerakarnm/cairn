import { useTranslation } from "react-i18next";
import { useParams } from "react-router";
import { formatBangkokTime } from "../board/format-date";
import NotFoundPage from "../pages/NotFoundPage";
import { CardDetailError, CardDetailLoading, CardDetailShell, CardLinks, FlagSection, SpecSection } from "./CardDetail";
import { useItemDetail } from "./use-card-detail";

export default function ItemDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const { data, error, isFetching, refetch, notFound, signedOut } = useItemDetail(id);

  if (notFound) return <NotFoundPage />;
  if (signedOut) return null;
  if (error) {
    return (
      <CardDetailShell title={t("card.title")}>
        <CardDetailError error={error} isFetching={isFetching} onRetry={() => void refetch()} />
      </CardDetailShell>
    );
  }
  if (!data) {
    return (
      <CardDetailShell title={t("card.title")}>
        <CardDetailLoading />
      </CardDetailShell>
    );
  }

  return (
    <CardDetailShell title={data.title}>
      <p className="muted wrap-anywhere m-0 text-sm">{t("card.project", { name: data.projectName })}</p>
      <p className="m-0 text-sm">{t("card.status", { status: t(`board.status.${data.column}`) })}</p>
      {data.laneNames.length > 0 && <p className="m-0 text-sm">{t("card.lanes", { names: data.laneNames.join(", ") })}</p>}
      <p className="muted m-0 text-sm">{t("card.created", { date: formatBangkokTime(data.createdAt) })}</p>
      <p className="muted m-0 text-sm">{t("card.moved", { date: formatBangkokTime(data.movedAt) })}</p>
      <CardLinks chatUrl={data.chatUrl} title={data.title} />
      <SpecSection spec={data.spec} />
      {data.flag && <FlagSection flag={data.flag} title={data.title} />}
    </CardDetailShell>
  );
}
