import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { formatBangkokTime, formatFinishedAt } from "../board/format-date";
import NotFoundPage from "../pages/NotFoundPage";
import { CardDetailError, CardDetailLoading, CardDetailShell, CardLinks, FlagSection, SpecSection } from "./CardDetail";
import { useTaskDetail } from "./use-card-detail";

export default function TaskDetailPage() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const { data, error, isFetching, refetch, notFound, signedOut } = useTaskDetail(id);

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
      <p className="m-0 text-sm">{t("card.status", { status: t(`board.status.${data.status}`) })}</p>
      <p className="m-0 text-sm">{t("card.lanes", { names: data.laneName })}</p>
      <p className="wrap-anywhere m-0 text-sm">
        {t("card.parent")} <Link to={`/items/${data.parent.id}`}>{data.parent.title}</Link>
      </p>
      <p className="muted m-0 text-sm">{t("card.created", { date: formatBangkokTime(data.createdAt) })}</p>
      <p className="muted m-0 text-sm">{t("card.moved", { date: formatBangkokTime(data.movedAt) })}</p>
      {data.finishedAt !== null && (
        <p className="muted m-0 text-sm">
          {t(data.status === "cancelled" ? "board.cancelledAt" : "board.finishedAt", { date: formatFinishedAt(data.finishedAt) })}
        </p>
      )}
      <CardLinks chatUrl={data.chatUrl} title={data.title} prUrl={data.prUrl} />
      <SpecSection spec={data.parent.spec} />
      {data.flag && <FlagSection flag={data.flag} title={data.title} />}
    </CardDetailShell>
  );
}
