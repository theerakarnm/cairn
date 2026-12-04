import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { THEMES } from "../../shared/constants";
import { apiErrorMessage } from "../api/error-message";
import { signOut } from "../auth/auth-api";
import { FormError } from "../auth/FormError";
import { meQuery } from "../auth/use-me";
import { BoardContent } from "../board/BoardContent";
import { SegmentedChoice } from "../components/SegmentedChoice";
import { Wordmark } from "../components/Wordmark";
import { PushChoice } from "../push/PushChoice";
import { useTheme } from "../theme/ThemeProvider";

export default function BoardPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { preference, setPreference } = useTheme();
  const [pushFailedTurningOn, setPushFailedTurningOn] = useState<boolean | null>(null);

  const signOutMutation = useMutation({
    mutationFn: signOut,
    // Once /api/me sees no session, the route guard moves on to Login.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: meQuery.queryKey }),
  });

  return (
    <div className="flex min-h-dvh flex-col bg-bg px-[5vw] pt-7 pb-12 text-fg">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b-2 border-rule pb-5">
        <Wordmark />
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <PushChoice onFailure={setPushFailedTurningOn} />
          <SegmentedChoice
            legend={t("board.themeLegend")}
            name="theme"
            className="mb-0"
            options={THEMES.map((theme) => ({ value: theme, label: t(`theme.${theme}`) }))}
            value={preference}
            onChange={setPreference}
          />
          <button type="button" className="btn btn-outline" disabled={signOutMutation.isPending} onClick={() => signOutMutation.mutate()}>
            {t("board.signOut")}
          </button>
        </div>
      </header>
      <main className="flex-1 py-10">
        {signOutMutation.isError && (
          <div className="mb-6">
            <FormError>{apiErrorMessage(t, signOutMutation.error)}</FormError>
          </div>
        )}
        {pushFailedTurningOn !== null && (
          <div className="mb-6">
            <FormError>{pushFailedTurningOn ? t("board.pushTurnOnFailed") : t("board.pushTurnOffFailed")}</FormError>
          </div>
        )}
        <h1 className="m-0 mb-8 text-[clamp(32px,7vw,48px)] leading-[1.25] font-extrabold">{t("board.title")}</h1>
        <BoardContent />
      </main>
    </div>
  );
}
