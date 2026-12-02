import { test } from "@playwright/test";
import { action, button, createButton, details, dialog, draftValues, expect, fill, findSaved, intercept, list, records, reload, row, savedValues, approvedScenario, seededTask, setup, submit, taskPath, type Task } from "../../support/task-management";

const scenario = (...args: Parameters<typeof approvedScenario>) => test(...approvedScenario(...args));
const fac = "FAC-005";
const cases = records(fac);
const releasePlaceholder = async () => { throw new Error("Failure route was not installed"); };

scenario(fac, "A failed list load is not an empty list", (page) => {
  const sample = cases["list-failure"];
  let release = releasePlaceholder;
  return [
    async () => {
      await setup(page, sample.account, sample.retryExpectedTasks);
      release = await intercept(page, "/api/tasks", "GET", sample.firstAttempt);
    },
    () => page.reload(),
    async () => {
      await expect(page.getByRole("alert")).toContainText(/couldn’t load your tasks/i);
      await expect(button(page, "Retry loading")).toBeEnabled();
      await expect(page.getByText(/no tasks yet|no matches/i)).toBeHidden();
    },
    async () => { await release(); await button(page, "Retry loading").click(); },
    async () => {
      for (const key of sample.retryExpectedTasks) await expect(row(page, seededTask(key).task.title)).toBeVisible();
    },
  ];
});

for (const { key, title, editing } of [
  { key: "create-failure", title: "An unconfirmed create keeps the draft and retry saves one task", editing: false },
  { key: "edit-failure", title: "An unconfirmed edit keeps the draft and last confirmed values", editing: true },
]) {
  scenario(fac, title, (page) => {
    const sample = cases[key];
    const original = editing ? seededTask(sample.task).task : undefined;
    let before: Task;
    let release = releasePlaceholder;
    return [
      async () => {
        await setup(page, sample.account, editing ? [sample.task] : []);
        if (original) before = await findSaved(page, original.title);
        else expect(await list(page)).toEqual(cases["no-tasks"].expectedTasks);
        release = await intercept(page, editing ? taskPath(before.id) : "/api/tasks", editing ? "PATCH" : "POST", sample.firstAttempt);
      },
      async () => {
        await (original ? action(page, "Edit", original.title) : createButton(page)).click();
        await fill(page, sample.input);
        await submit(page, editing ? "Save changes" : "Create task");
      },
      async () => {
        await expect(dialog(page).getByRole("alert")).toContainText(/couldn’t confirm the save/i);
        await draftValues(page, sample.input);
      },
      async () => {
        await expect(page.getByText(sample.input.title, { exact: true })).toBeHidden();
        if (original) expect(savedValues(await findSaved(page, original.title))).toEqual(savedValues(before));
        else expect(await list(page)).toEqual(cases["no-tasks"].expectedTasks);
        await expect(page.getByText(/task (created|updated|saved)\./i)).toBeHidden();
      },
      async () => {
        await release();
        await submit(page, editing ? "Save changes" : "Retry original save");
        await expect(dialog(page)).toBeHidden();
        await expect(row(page, sample.input.title)).toBeVisible();
        await reload(page);
      },
      async () => {
        await details(page, { ...sample.input, status: before?.status ?? "Active" });
        if (original) await expect(row(page, original.title)).toHaveCount(0);
        else {
          await expect(row(page, sample.input.title)).toHaveCount(sample.expectedCountAfterRetry);
          expect(await list(page)).toHaveLength(sample.expectedCountAfterRetry);
        }
      },
    ];
  });
}

for (const { key, title, actionName } of [
  { key: "complete-failure", title: "Failed completion leaves the task Active until retry succeeds", actionName: "Complete" },
  { key: "reopen-failure", title: "Failed reopening leaves the task Completed until retry succeeds", actionName: "Reopen" },
  { key: "delete-failure", title: "Failed deletion leaves the task present until retry succeeds", actionName: "Delete" },
]) {
  scenario(fac, title, (page) => {
    const sample = cases[key];
    const task = seededTask(sample.task).task;
    const deleting = actionName === "Delete";
    const retry = () => deleting ? button(dialog(page), /^(retry( deletion)?|delete permanently)$/i) : action(page, `Retry ${actionName.toLowerCase()}`, task.title);
    let release = releasePlaceholder;
    return [
      async () => {
        await setup(page, sample.account, [sample.task]);
        await details(page, task);
        const saved = await findSaved(page, task.title);
        release = await intercept(page, taskPath(saved.id), deleting ? "DELETE" : "PATCH", sample.firstAttempt);
      },
      async () => {
        await action(page, actionName, task.title).click();
        if (deleting) await submit(page, "Delete permanently");
      },
      async () => {
        const container = deleting ? dialog(page) : row(page, task.title);
        await expect(container.getByRole("alert")).toContainText(/couldn’t confirm.*try again/i);
        await expect(retry()).toBeEnabled();
        expect(savedValues(await findSaved(page, task.title))).toEqual(savedValues(task));
        if (deleting) await expect(page.getByText(/task deleted\./i)).toBeHidden();
        else await details(page, task);
      },
      async () => {
        await release();
        await retry().click();
        if (deleting) {
          await expect(dialog(page)).toBeHidden();
          await expect(row(page, task.title)).toHaveCount(0);
        } else await details(page, { ...task, status: sample.retryExpectedStatus });
        await reload(page);
      },
      async () => {
        if (deleting) {
          await expect(row(page, task.title)).toHaveCount(0);
          expect((await list(page)).some(({ title }) => title === task.title)).toBe(sample.retryExpectedPresent);
        } else await details(page, { ...task, status: sample.retryExpectedStatus });
      },
    ];
  });
}
