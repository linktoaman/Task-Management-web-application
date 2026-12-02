import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";
import { button, list, origin, rehearsal, request, signIn, signInLink, taskPath, type Viewport } from "./task-management";

export { button, expect, origin, signIn, test };
type Account = "avery" | "blair" | "casey";
type Criteria = { query?: string; status?: string; priority?: string };
type Step = () => Promise<unknown>;
const seed = JSON.parse(readFileSync(resolve(__dirname, "../fixtures/feat-002-search-filter.seed.json"), "utf8"));
const feature = readFileSync(resolve(__dirname, "../features/feat-002-search-filter.feature"), "utf8");

export const searchRehearsal = rehearsal as (typeof rehearsal & {
  accessibilitySetup?: { approvalReference: string; verifyNoMatchFeedback(page: Page): Promise<boolean> };
  diagnostics?: {
    armNextStorageReadFailure(account: Account, criteria: Criteria): Promise<() => Promise<void>>;
    collect(requestIds: string[]): Promise<{ enabledLayers: string[]; captures: { layer: string; content: string }[] }>;
  };
});
export const desktop = rehearsal?.viewports?.desktopBrowserViewports ?? [];
export const mobile = rehearsal?.viewports?.mobileBrowserViewports ?? [];
export const supported = (matrix: Viewport[]) => matrix.length > 0 && matrix.every(({ browser }) => browser === "chromium");

export function cases(fac: string) {
  const groups = [seed.queryCases, seed.failureCases, seed.journeyCases, seed.mutationCases, seed.responseOrderCases, seed.measurementCases];
  return Object.fromEntries(seed.scenarios[fac].map((key: string) => {
    const group = groups.find((candidate) => Object.hasOwn(candidate, key));
    if (!group) throw new Error(`Missing seed record ${fac}/${key}`);
    return [key, group[key]];
  }));
}

export const queryCase = (key: string) => seed.queryCases[key];
export const task = (key: string) => seed.tasks[key].task;

export function scenario(fac: string, title: string, plan: (page: Page, openPage: (options?: BrowserContextOptions) => Promise<Page>) => Step[], block?: string, requiresRehearsal = true) {
  const section = feature.split(/\n\s*@FEAT-002 /).slice(1).find((part) => part.startsWith(`@${fac}\n  Scenario: ${title}\n`));
  if (!section) throw new Error(`Unapproved scenario: ${fac} ${title}`);
  const names = Array.from(section.matchAll(/^\s+((?:Given|When|Then|And|But) .+)$/gm), ([, name]) => name);
  return [title, { tag: ["@FEAT-002", `@${fac}`] }, async ({ page }: { page: Page }) => {
    test.skip(Boolean(block), block);
    test.skip(requiresRehearsal && !rehearsal, "Requires an approved isolated HTTPS deployment, PostgreSQL and synthetic company accounts; SQLite is unsupported.");
    test.setTimeout(120000);
    if (requiresRehearsal) expect(new URL(origin).protocol).toBe("https:");
    const contexts: BrowserContext[] = [];
    const steps = plan(page, async (options) => {
      const context = await page.context().browser()!.newContext(options);
      contexts.push(context);
      return context.newPage();
    });
    expect(steps, "One callback per approved Gherkin step").toHaveLength(names.length);
    try {
      for (const [index, name] of names.entries()) await test.step(name, steps[index]);
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  }] as const;
}

export async function prepare(page: Page, account: Account) {
  await signIn(page, account);
  for (const { id } of await list(page)) await expect(await request(page, "DELETE", taskPath(id))).toBeOK();
  for (const record of Object.values(seed.tasks) as { task: Record<string, unknown>; metadata: { owner: Account } }[]) {
    if (record.metadata.owner !== account) continue;
    const { title, description, due_date, priority, status } = record.task;
    const response = await request(page, "POST", "/api/tasks", { title, description, due_date, priority });
    expect(response.status()).toBe(201);
    if (status === "Completed") await expect(await request(page, "PATCH", taskPath((await response.json()).id), { status })).toBeOK();
  }
}

export const titleSearch = (page: Page) => page.getByRole("searchbox", { name: "Search by title", exact: true });
export const status = (page: Page) => page.getByRole("combobox", { name: "Status", exact: true });
export const priority = (page: Page) => page.getByRole("combobox", { name: "Priority", exact: true });
export const clearAll = (page: Page) => button(page, "Clear all");
export const taskList = (page: Page) => page.getByRole("region", { name: "Task list", exact: true });
export const empty = (page: Page, name: string) => taskList(page).getByRole("heading", { name, exact: true });

export async function openWorkspace(page: Page) {
  await page.goto(origin);
  await expect(titleSearch(page)).toBeVisible();
}

export async function setup(page: Page, account: Account) {
  await prepare(page, account);
  await openWorkspace(page);
}

export async function signOut(page: Page) {
  await button(page, "Sign out").click();
  await expect(signInLink(page)).toBeVisible();
}

export async function apply(page: Page, { query, status: state, priority: rank }: Criteria) {
  if (state !== undefined) await status(page).selectOption(state);
  if (rank !== undefined) await priority(page).selectOption(rank);
  if (query !== undefined) await titleSearch(page).fill(query);
}

export async function assertCriteria(page: Page, criteria: Criteria) {
  await expect(titleSearch(page)).toHaveValue(criteria.query ?? "");
  await expect(status(page)).toHaveValue(criteria.status ?? "All");
  await expect(priority(page)).toHaveValue(criteria.priority ?? "");
}

export async function assertTasks(page: Page, keys: string[]) {
  const headers = taskList(page).getByRole("rowheader");
  await expect(headers).toHaveCount(keys.length);
  for (const key of keys) await expect(headers.getByText(task(key).title, { exact: true })).toBeVisible();
}

export async function assertCase(page: Page, record: { expectedTasks: string[]; emptyState?: string }) {
  if (record.emptyState) await expect(empty(page, record.emptyState)).toBeVisible();
  await assertTasks(page, record.expectedTasks);
}

export function countText(record: { criteria: Criteria; matching_count: number; total_count: number }) {
  const { criteria, matching_count: matches, total_count: total } = record;
  return Object.keys(criteria).length ? `${matches} of ${total} ${total === 1 ? "task" : "tasks"}` : `${matches} ${matches === 1 ? "task" : "tasks"}`;
}

export const count = (page: Page, text: string) => taskList(page).getByRole("status").filter({ hasText: new RegExp(`^${text}$`) });

export function matches(criteria: Criteria) {
  return (url: URL) => url.origin === new URL(origin).origin && url.pathname === "/api/tasks" &&
    ["query", "status", "priority"].every((key) => url.searchParams.get(key) === (criteria[key as keyof Criteria] ?? null));
}

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((fulfill, fail) => { resolve = fulfill; reject = fail; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

export async function delay(page: Page, criteria: Criteria) {
  const captured = deferred();
  const released = deferred();
  const finished = deferred();
  await page.route(matches(criteria), async (route) => {
    try {
      const browserRequest = route.request();
      const response = await route.fetch();
      await expect(response).toBeOK();
      captured.resolve();
      await released.promise;
      try {
        await route.fulfill({ response });
      } catch (error) {
        if (!browserRequest.failure()?.errorText.includes("ERR_ABORTED")) throw error;
      }
      const delivered = await browserRequest.response();
      if (delivered) await delivered.finished();
      finished.resolve();
    } catch (error) {
      captured.reject(error);
      finished.reject(error);
    }
  }, { times: 1 });
  page.once("close", released.resolve);
  return {
    captured: captured.promise,
    async release() {
      released.resolve();
      await finished.promise;
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    },
  };
}
