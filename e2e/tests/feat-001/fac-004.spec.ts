import { test } from "@playwright/test";
import { action, details, dialog, expect, records, reload, row, approvedScenario, search, setup, submit } from "../../support/task-management";

const scenario = (...args: Parameters<typeof approvedScenario>) => test(...approvedScenario(...args));
const fac = "FAC-004";
const { "deleted-task-absent": sample, "workshop-notes": { task } } = records(fac);

scenario(fac, "Cancel keeps the task and confirmation removes it permanently", (page) => [
  () => setup(page, "avery", [sample.task]),
  () => action(page, "Delete", task.title).click(),
  async () => {
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toHaveAccessibleDescription(new RegExp(task.title));
    await expect(dialog(page)).toHaveAccessibleDescription(/permanent|cannot be undone/i);
  },
  async () => { await submit(page, "Cancel"); await reload(page); },
  () => details(page, task),
  async () => { await action(page, "Delete", task.title).click(); await submit(page, "Delete permanently"); },
  async () => {
    await expect(dialog(page)).toBeHidden();
    await expect(row(page, task.title)).toHaveCount(0);
    await reload(page);
    await expect(row(page, task.title)).toHaveCount(0);
  },
  async () => {
    await search(page).fill(sample.query);
    await expect(row(page, task.title)).toHaveCount(0);
  },
]);
