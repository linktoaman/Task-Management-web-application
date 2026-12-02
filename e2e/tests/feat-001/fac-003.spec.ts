import { test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { action, details, expect, records, reload, row, approvedScenario, search, setup, status } from "../../support/task-management";

const scenario = (...args: Parameters<typeof approvedScenario>) => test(...approvedScenario(...args));
const fac = "FAC-003";
const { "status-transition": sample, "launch-brief": { task } } = records(fac);
const priority = (page: Page) => page.getByRole("combobox", { name: /priority/i });
async function restrict(page: Page) {
  await search(page).fill(sample.query);
  await priority(page).selectOption({ label: sample.priority });
}

scenario(fac, "Completing and reopening moves a task between status views without changing its details", (page) => [
  async () => { await setup(page, "avery", [sample.task]); await details(page, task); },
  async () => { await status(page, sample.statuses[0]); await restrict(page); await expect(row(page, task.title)).toBeVisible(); },
  () => action(page, "Complete", task.title).click(),
  async () => {
    await expect(row(page, task.title)).toHaveCount(0);
    await status(page, sample.statuses[1]);
    await expect(search(page)).toHaveValue(sample.query);
    await expect(priority(page).locator("option:checked")).toHaveText(sample.priority);
    await details(page, { ...task, status: sample.statuses[1] });
  },
  async () => {
    await action(page, "Reopen", task.title).click();
    await expect(row(page, task.title)).toHaveCount(0);
    await reload(page);
  },
  async () => {
    await restrict(page);
    await status(page, sample.statuses[1]);
    await expect(row(page, task.title)).toHaveCount(0);
    await status(page, sample.statuses[2]);
    await expect(row(page, task.title)).toBeVisible();
  },
  () => details(page, task),
]);
