import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";
import { answerTaskDetail, taskDetail } from "../test/card";
import { answer, apiError } from "../test/fake-api";
import { openPage } from "../test/render-app";

const PR_URL = "https://github.com/example/repo/pull/1";

describe("task detail page", () => {
  it("shows the task's status, lane, parent link and parent spec, and no PR link when none is stored", async () => {
    answerTaskDetail(
      taskDetail("t1", {
        title: "Build it",
        laneName: "api",
        parent: { id: "p1", title: "Worked idea", spec: "PARENT-SPEC-TEXT" },
      }),
    );
    const router = await openPage("/tasks/t1");

    expect(await screen.findByRole("heading", { level: 1, name: "Build it" })).toBeTruthy();
    expect(screen.getByText(th.card.project.replace("{{name}}", "Project one"))).toBeTruthy();
    expect(screen.getByText(th.card.status.replace("{{status}}", th.board.status.in_progress))).toBeTruthy();
    expect(screen.getByText(th.card.lanes.replace("{{names}}", "api"))).toBeTruthy();
    expect(screen.getByRole("link", { name: "Worked idea" }).getAttribute("href")).toBe("/items/p1");
    expect(screen.getByText("PARENT-SPEC-TEXT")).toBeTruthy();
    expect(screen.queryByRole("link", { name: th.board.prLabel.replace("{{title}}", "Build it") })).toBeNull();
    expect(router.state.location.pathname).toBe("/tasks/t1");
  });

  it("shows the pull request link in a new tab when one is stored", async () => {
    answerTaskDetail(taskDetail("t1", { title: "Under review", status: "pr_open", prUrl: PR_URL }));
    await openPage("/tasks/t1");

    const link = await screen.findByRole("link", { name: th.board.prLabel.replace("{{title}}", "Under review") });
    expect(link.getAttribute("href")).toBe(PR_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("renders no pull request link for a javascript url", async () => {
    answerTaskDetail(taskDetail("t1", { title: "Unsafe", prUrl: "javascript:alert(1)" }));
    await openPage("/tasks/t1");
    await screen.findByRole("heading", { level: 1, name: "Unsafe" });

    expect(screen.queryByRole("link", { name: th.board.prLabel.replace("{{title}}", "Unsafe") })).toBeNull();
  });

  it("shows that a finished task is done and when it finished, in Thailand time", async () => {
    answerTaskDetail(taskDetail("t1", { title: "Finished one", status: "done", finishedAt: 1_700_000_000_000 }));
    await openPage("/tasks/t1");

    expect(await screen.findByText(th.card.status.replace("{{status}}", th.board.status.done))).toBeTruthy();
    const finished = screen.getByText(/เสร็จเมื่อ/);
    expect(finished.textContent).toContain("15 พ.ย. 2566");
    expect(finished.textContent).toContain("05:13");
  });

  it("shows that a cancelled task was cancelled, not finished", async () => {
    answerTaskDetail(taskDetail("t1", { title: "Cancelled one", status: "cancelled", finishedAt: 1_700_000_000_000 }));
    await openPage("/tasks/t1");

    expect(await screen.findByText(th.card.status.replace("{{status}}", th.board.status.cancelled))).toBeTruthy();
    expect(screen.getByText(/ยกเลิกเมื่อ/)).toBeTruthy();
    expect(screen.queryByText(/เสร็จเมื่อ/)).toBeNull();
  });

  it("shows the not-found page for an unknown task id", async () => {
    answer("GET /api/tasks/:id", apiError(404, "NOT_FOUND"));
    const router = await openPage("/tasks/missing");

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.notFound.title })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/tasks/missing");
  });
});
