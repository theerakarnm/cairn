import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { WriterTokenList } from "../../shared/schemas/writer-tokens";
import { queryClient } from "../api/query-client";
import th from "../i18n/th.json";
import { formatFinishedAt } from "../lib/format-date";
import { answer, apiError, lastJsonSentTo, requestsTo, signedOut } from "../test/fake-api";
import { findPageAlert, openPage } from "../test/render-app";
import { answerTokens, fakePlainToken, settingsProject, token, tokenList, tokenProject } from "../test/writer-tokens";

const AT = 1_700_000_000_000;
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((result, [name, value]) => result.replace(`{{${name}}}`, String(value)), text);
const table = (name: string) => screen.findByRole("table", { name });
const bodyRows = (list: HTMLElement) => within(list).getAllByRole("row").slice(1) as HTMLTableRowElement[];
const projects = [settingsProject("p1"), settingsProject("p2"), settingsProject("p3")];

const nameField = () => screen.getByRole("textbox", { name: th.settings.issue.name });
const roleField = () => screen.getByRole("combobox", { name: th.settings.issue.role });
const picker = () => screen.queryByRole("group", { name: th.settings.picker.legend });
const submitIssue = () => fireEvent.click(screen.getByRole("button", { name: th.settings.issue.submit }));

/** Answers the list with `first`, then with `after` once the app asks again. */
function answerTokensThen(first: Partial<WriterTokenList>, after: Partial<WriterTokenList>) {
  answer("GET /api/settings/tokens", () => (requestsTo("GET /api/settings/tokens").length > 1 ? tokenList(after) : tokenList(first)));
}

function issuedAnswer(name: string, warning: "unbound" | null = null, plainToken = fakePlainToken()) {
  return () => Response.json({ token: token("new", { name, role: "coordinator" }), plainToken, warning }, { status: 201 });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("settings page states", () => {
  it("shows the title and a loading line while it loads, with the settings tab current", async () => {
    answer("GET /api/settings/tokens", () => new Promise(() => {}));
    await openPage("/settings");

    expect(screen.getByRole("heading", { level: 1, name: th.settings.title })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe(th.projectShell.loading);
    const tabs = within(screen.getByRole("navigation", { name: th.projectShell.navLabel }));
    const tab = tabs.getByRole("link", { name: th.projectShell.settings });
    expect(tab.getAttribute("href")).toBe("/settings");
    expect(tab.getAttribute("aria-current")).toBe("page");
    expect(tabs.getByRole("link", { name: th.projectShell.system }).getAttribute("aria-current")).toBeNull();
  });

  it("shows the error and retries on the button", async () => {
    answer("GET /api/settings/tokens", apiError(429, "RATE_LIMITED"));
    await openPage("/settings");
    expect((await findPageAlert()).textContent).toContain(th.errors.api.RATE_LIMITED);

    answerTokens({});
    fireEvent.click(screen.getByRole("button", { name: th.projectShell.retry }));

    expect(await screen.findByText(th.settings.active.empty)).toBeTruthy();
    expect(within(screen.getByRole("main")).queryByRole("alert")).toBeNull();
  });

  it("goes to Login when the list answers 401", async () => {
    answer("GET /api/settings/tokens", () => {
      signedOut();
      return apiError(401, "UNAUTHORIZED");
    });
    await openPage("/settings");

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.login.title })).toBeTruthy();
  });

  it("sends a signed-out visit to Login and asks for nothing", async () => {
    signedOut();
    answerTokens({ active: [token("a", { name: "secret-bot" })] });
    const router = await openPage("/settings");

    expect(router.state.location.pathname).toBe("/login");
    expect(requestsTo("GET /api/settings/tokens")).toEqual([]);
    expect(screen.queryByText("secret-bot")).toBeNull();
  });
});

describe("settings token lists", () => {
  it("shows active tokens with role, projects and date, and revoked tokens apart", async () => {
    answerTokens({
      active: [
        token("a", { name: "desk", role: "front_desk", projects: "all", createdAt: AT }),
        token("b", { name: "eng", role: "engineer", projects: [] }),
        token("c", { name: "coord", role: "coordinator", projects: [tokenProject("p1"), tokenProject("p2")] }),
      ],
      revoked: [token("r", { name: "old-bot", role: "ba", projects: "all", revokedAt: AT + 60_000 })],
      projects,
    });
    await openPage("/settings");

    const [desk, eng, coord] = bodyRows(await table(th.settings.active.title));
    expect(desk?.textContent).toContain("desk");
    expect(desk?.textContent).toContain(th.settings.roles.front_desk);
    expect(desk?.textContent).toContain(th.settings.allProjects);
    expect(desk?.textContent).toContain(formatFinishedAt(AT));
    expect(within(eng as HTMLElement).getByText(th.settings.noProjects).className).toContain("em-badge--warning");
    expect(eng?.textContent).toContain(th.settings.roles.engineer);
    expect(coord?.textContent).toContain("Project p1, Project p2");
    expect(coord?.textContent).not.toContain(th.settings.noProjects);

    expect(within(desk as HTMLElement).queryByRole("button", { name: fill(th.settings.edit.buttonLabel, { name: "desk" }) })).toBeNull();
    expect(within(desk as HTMLElement).getByRole("button", { name: fill(th.settings.revoke.buttonLabel, { name: "desk" }) })).toBeTruthy();
    expect(within(coord as HTMLElement).getByRole("button", { name: fill(th.settings.edit.buttonLabel, { name: "coord" }) })).toBeTruthy();

    const revoked = await table(th.settings.revoked.title);
    const [old] = bodyRows(revoked);
    expect(old?.textContent).toContain("old-bot");
    expect(old?.textContent).toContain(th.settings.roles.ba);
    expect(old?.textContent).toContain(formatFinishedAt(AT + 60_000));
    expect(within(revoked).queryAllByRole("button")).toEqual([]);
  });

  it("labels every cell so the phone layout can stack it", async () => {
    answerTokens({ active: [token("a")] });
    await openPage("/settings");

    const [row] = bodyRows(await table(th.settings.active.title));
    const labels = [...(row?.querySelectorAll("[data-label]") ?? [])].map((cell) => cell.getAttribute("data-label"));
    expect(labels).toEqual([th.settings.cols.name, th.settings.cols.role, th.settings.cols.projects, th.settings.cols.created, th.settings.cols.actions]);
  });

  it("says so when there are no tokens", async () => {
    answerTokens({});
    await openPage("/settings");

    expect(await screen.findByText(th.settings.active.empty)).toBeTruthy();
    expect(screen.getByText(th.settings.revoked.empty)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("issuing a token", () => {
  it("shows the project picker only for a coordinator or engineer and clears it when the role changes", async () => {
    answerTokens({ projects });
    await openPage("/settings");
    await screen.findByText(th.settings.active.empty);

    expect(roleField()).toHaveProperty("value", "engineer");
    expect(picker()).toBeTruthy();
    fireEvent.change(roleField(), { target: { value: "front_desk" } });
    expect(picker()).toBeNull();
    fireEvent.change(roleField(), { target: { value: "ba" } });
    expect(picker()).toBeNull();

    fireEvent.change(roleField(), { target: { value: "coordinator" } });
    const group = picker() as HTMLElement;
    expect(within(group).getAllByRole("checkbox").map((box) => box.closest("label")?.textContent)).toEqual(["Project p1", "Project p2", "Project p3"]);
    fireEvent.click(within(group).getByRole("checkbox", { name: "Project p2" }));
    expect(within(group).getByRole("checkbox", { name: "Project p2" })).toHaveProperty("checked", true);

    fireEvent.change(roleField(), { target: { value: "ba" } });
    expect(picker()).toBeNull();
    fireEvent.change(roleField(), { target: { value: "engineer" } });
    expect(within(picker() as HTMLElement).getByRole("checkbox", { name: "Project p2" })).toHaveProperty("checked", false);
  });

  it("sends the exact body, shows the token once, and keeps it in no cache after closing", async () => {
    const plainToken = fakePlainToken();
    answerTokens({ projects });
    answer("POST /api/settings/tokens", issuedAnswer("deploy-bot", null, plainToken));
    await openPage("/settings");
    await screen.findByText(th.settings.active.empty);

    fireEvent.change(nameField(), { target: { value: "deploy-bot" } });
    fireEvent.change(roleField(), { target: { value: "coordinator" } });
    fireEvent.click(within(picker() as HTMLElement).getByRole("checkbox", { name: "Project p3" }));
    fireEvent.click(within(picker() as HTMLElement).getByRole("checkbox", { name: "Project p1" }));
    submitIssue();

    expect(await lastJsonSentTo("POST /api/settings/tokens")).toEqual({ name: "deploy-bot", role: "coordinator", projectIds: ["p1", "p3"] });
    const panel = await screen.findByRole("region", { name: fill(th.settings.issued.title, { name: "deploy-bot" }) });
    const field = within(panel).getByRole("textbox", { name: th.settings.issued.label }) as HTMLInputElement;
    expect(field.value).toBe(plainToken);
    expect(field.readOnly).toBe(true);
    expect(field.getAttribute("autocomplete")).toBe("off");
    expect(field.closest("form")).toBeNull();
    expect(within(panel).getByText(th.settings.issued.once)).toBeTruthy();
    expect(within(panel).queryByText(th.settings.unboundWarning)).toBeNull();
    expect(nameField()).toHaveProperty("value", "");
    expect(roleField()).toHaveProperty("value", "engineer");
    expect(window.location.href).not.toContain(plainToken);
    // The token sits in the mutation while the panel is open, so the check below would catch a cache that kept it.
    expect(JSON.stringify(queryClient.getMutationCache().getAll().map((mutation) => mutation.state))).toContain(plainToken);

    fireEvent.click(within(panel).getByRole("button", { name: th.settings.issued.done }));

    expect(screen.queryByRole("region", { name: fill(th.settings.issued.title, { name: "deploy-bot" }) })).toBeNull();
    expect(document.body.innerHTML).not.toContain(plainToken);
    await waitFor(() => {
      expect(JSON.stringify(queryClient.getMutationCache().getAll().map((mutation) => mutation.state))).not.toContain(plainToken);
      expect(JSON.stringify(queryClient.getQueryCache().getAll().map((query) => query.state.data))).not.toContain(plainToken);
    });
  });

  it("refreshes the list after issuing", async () => {
    answerTokensThen({ projects }, { active: [token("new", { name: "deploy-bot" })], projects });
    answer("POST /api/settings/tokens", issuedAnswer("deploy-bot"));
    await openPage("/settings");
    await screen.findByText(th.settings.active.empty);

    fireEvent.change(nameField(), { target: { value: "deploy-bot" } });
    submitIssue();

    const [row] = bodyRows(await table(th.settings.active.title));
    expect(row?.textContent).toContain("deploy-bot");
  });

  it("refuses a bad name in Thai and sends nothing", async () => {
    answerTokens({ projects });
    await openPage("/settings");
    await screen.findByText(th.settings.active.empty);

    fireEvent.change(nameField(), { target: { value: "bad name!" } });
    submitIssue();

    expect((await findPageAlert()).textContent).toContain(th.settings.issue.nameInvalid);
    expect(nameField().getAttribute("aria-invalid")).toBe("true");
    expect(requestsTo("POST /api/settings/tokens")).toEqual([]);
  });

  it("shows the conflict text when the name is taken, and no token", async () => {
    answerTokens({ projects });
    answer("POST /api/settings/tokens", apiError(409, "CONFLICT"));
    await openPage("/settings");
    await screen.findByText(th.settings.active.empty);

    fireEvent.change(nameField(), { target: { value: "taken-bot" } });
    submitIssue();

    const text = (await findPageAlert()).textContent;
    expect(text).toContain(th.settings.issue.nameTaken);
    expect(text).not.toContain(th.errors.api.CONFLICT);
    expect(screen.queryByRole("textbox", { name: th.settings.issued.label })).toBeNull();
    expect(nameField()).toHaveProperty("value", "taken-bot");
  });

  it("drops a stale conflict when a bad name is submitted next, and sends nothing more", async () => {
    answerTokens({ projects });
    answer("POST /api/settings/tokens", apiError(409, "CONFLICT"));
    await openPage("/settings");
    await screen.findByText(th.settings.active.empty);

    fireEvent.change(nameField(), { target: { value: "taken-bot" } });
    submitIssue();
    await screen.findByText(th.settings.issue.nameTaken);

    fireEvent.change(nameField(), { target: { value: "bad name!" } });
    submitIssue();

    await waitFor(() => expect(screen.queryByText(th.settings.issue.nameTaken)).toBeNull());
    const alerts = within(screen.getByRole("main")).getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain(th.settings.issue.nameInvalid);
    expect(requestsTo("POST /api/settings/tokens")).toHaveLength(1);
  });

  it("warns before and after issuing a coordinator or engineer with no projects", async () => {
    answerTokens({ projects });
    answer("POST /api/settings/tokens", issuedAnswer("lonely-bot", "unbound"));
    await openPage("/settings");
    await screen.findByText(th.settings.active.empty);

    expect(within(picker() as HTMLElement).getByText(th.settings.unboundWarning)).toBeTruthy();
    fireEvent.change(nameField(), { target: { value: "lonely-bot" } });
    submitIssue();

    expect(await lastJsonSentTo("POST /api/settings/tokens")).toEqual({ name: "lonely-bot", role: "engineer", projectIds: [] });
    const panel = await screen.findByRole("region", { name: fill(th.settings.issued.title, { name: "lonely-bot" }) });
    expect(within(panel).getByText(th.settings.unboundWarning)).toBeTruthy();
  });
});

describe("copying the new token", () => {
  async function openIssuedPanel() {
    answerTokens({ projects });
    answer("POST /api/settings/tokens", issuedAnswer("copy-bot"));
    await openPage("/settings");
    await screen.findByText(th.settings.active.empty);
    fireEvent.change(nameField(), { target: { value: "copy-bot" } });
    submitIssue();
    return screen.findByRole("region", { name: fill(th.settings.issued.title, { name: "copy-bot" }) });
  }

  it("copies the token and says so", async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void written.push(text) } });
    const panel = await openIssuedPanel();

    fireEvent.click(within(panel).getByRole("button", { name: th.settings.issued.copy }));

    expect(await within(panel).findByText(th.settings.issued.copied)).toBeTruthy();
    expect(written).toEqual([fakePlainToken()]);
    expect(within(panel).queryByRole("alert")).toBeNull();
  });

  it.each([
    ["the clipboard refuses", () => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } })],
    ["there is no clipboard", () => undefined],
  ])("says the copy failed when %s", async (_case, setUp) => {
    setUp();
    const panel = await openIssuedPanel();

    fireEvent.click(within(panel).getByRole("button", { name: th.settings.issued.copy }));

    expect((await within(panel).findByRole("alert")).textContent).toContain(th.settings.issued.copyFailed);
    expect(within(panel).queryByText(th.settings.issued.copied)).toBeNull();
  });
});

describe("editing a token's projects", () => {
  const coord = token("c", { name: "coord", role: "coordinator", projects: [tokenProject("p1"), tokenProject("p2")] });
  const editButton = () => screen.getByRole("button", { name: fill(th.settings.edit.buttonLabel, { name: "coord" }) });
  const editor = () => screen.queryByRole("group", { name: fill(th.settings.edit.legend, { name: "coord" }) });
  const box = (name: string) => within(editor() as HTMLElement).getByRole("checkbox", { name });

  it("sends the full new list after adding one and removing one, then closes", async () => {
    answerTokens({ active: [coord], projects });
    answer("PUT /api/settings/tokens/:id/projects", () => ({ ...coord, projects: [tokenProject("p2"), tokenProject("p3")] }));
    await openPage("/settings");
    await table(th.settings.active.title);

    fireEvent.click(editButton());
    expect([box("Project p1"), box("Project p2"), box("Project p3")].map((input) => (input as HTMLInputElement).checked)).toEqual([true, true, false]);
    fireEvent.click(box("Project p1"));
    fireEvent.click(box("Project p3"));
    fireEvent.click(screen.getByRole("button", { name: th.settings.edit.save }));

    expect(await lastJsonSentTo("PUT /api/settings/tokens/c/projects")).toEqual({ projectIds: ["p2", "p3"] });
    await waitFor(() => expect(editor()).toBeNull());
    await waitFor(() => expect(requestsTo("GET /api/settings/tokens")).toHaveLength(2));
  });

  it("saves a coordinator with no projects, with the warning", async () => {
    answerTokens({ active: [coord], projects });
    answer("PUT /api/settings/tokens/:id/projects", () => ({ ...coord, projects: [] }));
    await openPage("/settings");
    await table(th.settings.active.title);

    fireEvent.click(editButton());
    fireEvent.click(box("Project p1"));
    fireEvent.click(box("Project p2"));
    expect(within(editor() as HTMLElement).getByText(th.settings.unboundWarning)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: th.settings.edit.save }));

    expect(await lastJsonSentTo("PUT /api/settings/tokens/c/projects")).toEqual({ projectIds: [] });
  });

  it("keeps the owner's ticks through a background refresh", async () => {
    answerTokens({ active: [coord], projects });
    await openPage("/settings");
    await table(th.settings.active.title);

    fireEvent.click(editButton());
    fireEvent.click(box("Project p1"));
    await queryClient.invalidateQueries({ queryKey: ["settings", "tokens"] });

    expect(requestsTo("GET /api/settings/tokens")).toHaveLength(2);
    expect((box("Project p1") as HTMLInputElement).checked).toBe(false);
  });

  it("shows the not-found text and refreshes the list when the token is gone", async () => {
    answerTokensThen({ active: [coord], projects }, { revoked: [{ ...coord, revokedAt: AT }], projects });
    answer("PUT /api/settings/tokens/:id/projects", apiError(404, "NOT_FOUND"));
    await openPage("/settings");
    await table(th.settings.active.title);

    fireEvent.click(editButton());
    fireEvent.click(box("Project p3"));
    fireEvent.click(screen.getByRole("button", { name: th.settings.edit.save }));

    await waitFor(() => expect(requestsTo("GET /api/settings/tokens")).toHaveLength(2));
    expect(await screen.findByText(th.settings.active.empty)).toBeTruthy();
    expect((await findPageAlert()).textContent).toContain(th.errors.api.NOT_FOUND);
  });
});

describe("revoking a token", () => {
  const eng = token("b", { name: "eng", role: "engineer", projects: [tokenProject("p1")] });
  const revokeButton = () => screen.getByRole("button", { name: fill(th.settings.revoke.buttonLabel, { name: "eng" }) });
  const confirmPanel = () => screen.queryByRole("region", { name: fill(th.settings.revoke.confirm, { name: "eng" }) });

  it("asks first, and cancelling sends nothing", async () => {
    answerTokens({ active: [eng], projects });
    await openPage("/settings");
    await table(th.settings.active.title);

    fireEvent.click(revokeButton());
    const panel = confirmPanel() as HTMLElement;
    expect(within(panel).getByText(th.settings.revoke.note)).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: th.settings.revoke.cancel }));

    expect(confirmPanel()).toBeNull();
    expect(requestsTo("POST /api/settings/tokens/b/revoke")).toEqual([]);
  });

  it("revokes on confirm and moves the token to the revoked list", async () => {
    answerTokensThen({ active: [eng], projects }, { revoked: [{ ...eng, revokedAt: AT }], projects });
    answer("POST /api/settings/tokens/:id/revoke", () => ({ ...eng, revokedAt: AT }));
    await openPage("/settings");
    await table(th.settings.active.title);

    fireEvent.click(revokeButton());
    fireEvent.click(within(confirmPanel() as HTMLElement).getByRole("button", { name: th.settings.revoke.submit }));

    await waitFor(() => expect(requestsTo("POST /api/settings/tokens/b/revoke")).toHaveLength(1));
    const [row] = bodyRows(await table(th.settings.revoked.title));
    expect(row?.textContent).toContain("eng");
    expect(screen.getByText(th.settings.active.empty)).toBeTruthy();
  });

  it("shows the conflict text and refreshes the list when it was already revoked", async () => {
    answerTokensThen({ active: [eng], projects }, { revoked: [{ ...eng, revokedAt: AT }], projects });
    answer("POST /api/settings/tokens/:id/revoke", apiError(409, "CONFLICT"));
    await openPage("/settings");
    await table(th.settings.active.title);

    fireEvent.click(revokeButton());
    fireEvent.click(within(confirmPanel() as HTMLElement).getByRole("button", { name: th.settings.revoke.submit }));

    await waitFor(() => expect(requestsTo("GET /api/settings/tokens")).toHaveLength(2));
    expect(bodyRows(await table(th.settings.revoked.title))[0]?.textContent).toContain("eng");
    expect((await findPageAlert()).textContent).toContain(th.errors.api.CONFLICT);
  });
});

describe("a project's GitHub repo", () => {
  const linked = settingsProject("p1", { repo: "example-org/board" });
  const unlinked = settingsProject("p2");
  const reposTable = () => table(th.settings.repos.title);
  const editButton = (name: string) => screen.getByRole("button", { name: fill(th.settings.repos.buttonLabel, { name }) });
  const repoField = (name: string) => screen.getByRole("textbox", { name: fill(th.settings.repos.label, { name }) });
  const save = () => fireEvent.click(screen.getByRole("button", { name: th.settings.repos.save }));

  async function openEditor(project: typeof linked) {
    await openPage("/settings");
    await reposTable();
    fireEvent.click(editButton(project.name));
    return repoField(project.name);
  }

  it("lists every project with its repo, and says so when it has none", async () => {
    answerTokens({ projects: [linked, unlinked] });
    await openPage("/settings");

    const [first, second] = bodyRows(await reposTable());
    expect(first?.textContent).toContain("Project p1");
    expect(first?.textContent).toContain("example-org/board");
    expect(second?.textContent).toContain("Project p2");
    expect(second?.textContent).toContain(th.settings.repos.none);
    expect([...(first?.querySelectorAll("[data-label]") ?? [])].map((cell) => cell.getAttribute("data-label"))).toEqual([
      th.settings.cols.project,
      th.settings.cols.repo,
      th.settings.cols.actions,
    ]);
  });

  it("sets a repo, trimmed and in lowercase, then closes the editor and shows the new repo", async () => {
    answerTokensThen({ projects: [unlinked] }, { projects: [{ ...unlinked, repo: "example-org/new-board" }] });
    answer("PUT /api/projects/:project/repo", () => ({ ...unlinked, repo: "example-org/new-board" }));
    const field = await openEditor(unlinked);

    expect(field).toHaveProperty("value", "");
    expect(screen.queryByRole("button", { name: th.settings.repos.clear })).toBeNull();
    fireEvent.change(field, { target: { value: "  Example-Org/New-Board " } });
    save();

    expect(await lastJsonSentTo("PUT /api/projects/project-p2/repo")).toEqual({ repo: "example-org/new-board" });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: fill(th.settings.repos.label, { name: unlinked.name }) })).toBeNull());
    await waitFor(() => expect(bodyRows(screen.getByRole("table", { name: th.settings.repos.title }))[0]?.textContent).toContain("example-org/new-board"));
  });

  it("clears a repo", async () => {
    answerTokensThen({ projects: [linked] }, { projects: [{ ...linked, repo: null }] });
    answer("PUT /api/projects/:project/repo", () => ({ ...linked, repo: null }));
    const field = await openEditor(linked);

    expect(field).toHaveProperty("value", "example-org/board");
    fireEvent.click(screen.getByRole("button", { name: th.settings.repos.clear }));

    expect(await lastJsonSentTo("PUT /api/projects/project-p1/repo")).toEqual({ repo: null });
    await waitFor(() => expect(bodyRows(screen.getByRole("table", { name: th.settings.repos.title }))[0]?.textContent).toContain(th.settings.repos.none));
  });

  it("refuses a repo that is not owner/name in Thai and sends nothing", async () => {
    answerTokens({ projects: [unlinked] });
    const field = await openEditor(unlinked);

    fireEvent.change(field, { target: { value: "https://github.com/example-org/board" } });
    save();

    expect((await findPageAlert()).textContent).toContain(th.settings.repos.invalid);
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(requestsTo("PUT /api/projects/project-p2/repo")).toEqual([]);
  });

  it("says the repo belongs to another project on 409, and keeps the editor open", async () => {
    answerTokens({ projects: [unlinked] });
    answer("PUT /api/projects/:project/repo", apiError(409, "CONFLICT"));
    const field = await openEditor(unlinked);

    fireEvent.change(field, { target: { value: "example-org/board" } });
    save();

    const text = (await findPageAlert()).textContent;
    expect(text).toContain(th.settings.repos.taken);
    expect(text).not.toContain(th.errors.api.CONFLICT);
    expect(repoField(unlinked.name)).toHaveProperty("value", "example-org/board");
  });

  it.each([
    ["400", apiError(400, "VALIDATION_ERROR"), th.settings.repos.invalid],
    ["500", apiError(500, "INTERNAL_ERROR"), th.errors.api.INTERNAL_ERROR],
  ])("shows the Thai text for a %s answer", async (_status, reply, message) => {
    answerTokens({ projects: [unlinked] });
    answer("PUT /api/projects/:project/repo", reply);
    const field = await openEditor(unlinked);

    fireEvent.change(field, { target: { value: "example-org/board" } });
    save();

    expect((await findPageAlert()).textContent).toContain(message);
  });
});
