import { apply, assertCase, assertCriteria, button, cases, empty, expect, matches, openWorkspace, prepare, queryCase, scenario, setup, taskList, test } from "../../support/search-filter";

const fac = "FAC-002";
const records = cases(fac);
const unfiltered = records["unfiltered-list"];
const emptyWorkspace = records["empty-workspace"];
const unmatched = records["unmatched-title"];
const retry = records["combined-search-retry"];

test(...scenario(fac, "An empty workspace offers to create a task", (page) => [
  () => prepare(page, emptyWorkspace.account),
  () => openWorkspace(page),
  async () => {
    await assertCase(page, emptyWorkspace);
    await expect(button(taskList(page), "Create task")).toBeVisible();
    await expect(button(taskList(page), "Create task")).toBeEnabled();
  },
]));

test(...scenario(fac, "An unmatched search can be cleared without leaving the workspace", (page) => {
  let initialUrl: string;
  let timeOrigin: number;
  return [
    async () => {
      await setup(page, unfiltered.account);
      await assertCase(page, unfiltered);
      initialUrl = page.url();
      timeOrigin = await page.evaluate(() => performance.timeOrigin);
    },
    () => apply(page, unmatched.criteria),
    async () => {
      await assertCase(page, unmatched);
      await expect(empty(page, emptyWorkspace.emptyState)).toHaveCount(0);
    },
    () => button(taskList(page), "Clear search and filters").click(),
    async () => {
      await assertCase(page, unfiltered);
      await expect(page).toHaveURL(initialUrl);
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
    },
  ];
}));

test(...scenario(fac, "Retry loading preserves the current criteria", (page) => {
  const failed = queryCase(retry.queryCase);
  const recovered = queryCase(retry.retryQueryCase);
  return [
    async () => { await setup(page, failed.account); await assertCase(page, unfiltered); },
    () => page.route(matches(failed.criteria), (route) => route.fulfill({ status: retry.firstAttempt.status, json: retry.firstAttempt.body }), { times: 1 }),
    () => apply(page, failed.criteria),
    async () => {
      await expect(taskList(page).getByRole("alert")).toContainText(/couldn’t load your tasks/i);
      await expect(button(page, "Retry loading")).toBeEnabled();
      await expect(empty(page, unmatched.emptyState)).toHaveCount(0);
      await expect(empty(page, emptyWorkspace.emptyState)).toHaveCount(0);
    },
    async () => {
      const pending = page.waitForResponse((response) => matches(recovered.criteria)(new URL(response.url())));
      await button(page, "Retry loading").click();
      expect((await pending).ok()).toBe(true);
    },
    async () => { await assertCriteria(page, recovered.criteria); await assertCase(page, recovered); },
  ];
}));
