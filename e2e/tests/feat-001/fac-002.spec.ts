import { test } from "@playwright/test";
import type { APIResponse } from "@playwright/test";
import { action, create, createButton, details, dialog, draftValues, expect, fieldError, fill, findSaved, intercept, list, records, reload, request, row, approvedScenario, setup, submit } from "../../support/task-management";

const scenario = (...args: Parameters<typeof approvedScenario>) => test(...approvedScenario(...args));
const fac = "FAC-002";
const cases = records(fac);
const empty = cases["no-tasks"];

scenario(fac, "A title alone is enough to create a task", (page) => {
  const sample = cases["title-only"];
  return [
    async () => { await setup(page, sample.account); expect(await list(page)).toEqual(empty.expectedTasks); },
    async () => { await create(page, sample.input); await reload(page); },
    () => details(page, { ...sample.input, ...sample.expected }),
  ];
});

for (const { key, title, message } of [
  { key: "whitespace-title", title: "A whitespace-only title is rejected without losing other entries", message: /enter a valid title/i },
  { key: "impossible-date", title: "An impossible date is rejected without losing other entries", message: /enter a valid date/i },
]) {
  scenario(fac, title, (page) => {
    const sample = cases[key];
    const retained = { ...sample.input };
    delete retained[sample.errorField];
    return [
      async () => {
        await setup(page, sample.account);
        expect(await list(page)).toEqual(empty.expectedTasks);
        await createButton(page).click();
      },
      async () => { await fill(page, sample.input); await submit(page, "Create task"); },
      async () => { await fieldError(page, sample.errorField, message); expect(await list(page)).toEqual(empty.expectedTasks); },
      () => draftValues(page, retained),
    ];
  });
}

scenario(fac, "A direct create request rejects an unsupported priority", (page) => {
  const sample = cases["unsupported-priority-request"];
  let response: APIResponse;
  return [
    async () => { await setup(page, sample.account); expect(await list(page)).toEqual(cases[sample.verifyList].expectedTasks); },
    async () => { response = await request(page, "POST", "/api/tasks", sample.input); },
    async () => {
      expect(response.status()).toBe(sample.expectedResponse.status);
      expect(await response.json()).toEqual(sample.expectedResponse.body);
      expect(await list(page)).toEqual(cases[sample.verifyList].expectedTasks);
    },
  ];
});

scenario(fac, "A priority error from a save leaves the browser draft intact", (page) => {
  const sample = cases["browser-priority-field-error"];
  return [
    async () => {
      await setup(page, sample.account);
      expect(await list(page)).toEqual(empty.expectedTasks);
      await intercept(page, "/api/tasks", "POST", sample.controlledResponse);
    },
    async () => { await createButton(page).click(); await fill(page, sample.input); await submit(page, "Create task"); },
    async () => {
      await fieldError(page, sample.expected.errorField, /select low, medium, or high priority/i);
      await expect(row(page, sample.input.title)).toHaveCount(0);
      expect(await list(page)).toEqual(empty.expectedTasks);
    },
    () => draftValues(page, sample.input),
  ];
});

scenario(fac, "An edit can save a past due date and later clear optional fields", (page) => {
  const sample = cases["past-date-and-clear"];
  const originalTitle = "Prepare the launch brief";
  let originalId: string;
  return [
    async () => { await setup(page, "avery", [sample.task]); originalId = (await findSaved(page, originalTitle)).id; },
    async () => {
      await action(page, "Edit", originalTitle).click();
      await fill(page, sample.edit);
      await submit(page, "Save changes");
      await expect(dialog(page)).toBeHidden();
    },
    () => reload(page),
    async () => {
      await details(page, { ...sample.edit, status: "Active" });
      expect((await findSaved(page, sample.edit.title)).id).toBe(originalId);
    },
    async () => {
      await action(page, "Edit", sample.edit.title).click();
      await fill(page, sample.clear);
      await submit(page, "Save changes");
      await expect(dialog(page)).toBeHidden();
      await reload(page);
    },
    () => details(page, { ...sample.edit, ...sample.clear, status: "Active" }),
  ];
});
