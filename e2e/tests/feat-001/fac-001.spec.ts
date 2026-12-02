import { test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { action, attempt, button, create, dialog, expect, fill, origin, records, reload, request, row, approvedScenario, separate, setup, signIn, signInLink, submit, verifyAccount, workspace } from "../../support/task-management";

const scenario = (...args: Parameters<typeof approvedScenario>) => test(...approvedScenario(...args));
const fac = "FAC-001";
const cases = records(fac);
const launch = cases["launch-brief"].task;
const retryCase = cases["declined-then-eligible"];
const crossDevice = cases["cross-device"];

scenario(fac, "A failed company sign-in can be retried safely", (page) => {
  const retry = page.getByRole("link", { name: /try company sign-in again/i });
  const noData = async () => {
    await expect(workspace(page)).toBeHidden();
    await expect(page.getByText(launch.title, { exact: true })).toBeHidden();
    expect((await request(page, "GET", "/api/tasks")).status()).toBe(401);
  };
  return [
    async () => {
      await setup(page, retryCase.account, [retryCase.expectedVisibleTask]);
      await button(page, "Sign out").click();
      await expect(signInLink(page)).toBeVisible();
    },
    () => attempt(page, retryCase.account, "decline"),
    async () => {
      await expect(page.getByRole("heading", { name: /unable to sign in/i })).toBeVisible();
      await expect(retry).toBeVisible();
      await noData();
    },
    () => attempt(page, retryCase.account, "accept", retry),
    async () => {
      await verifyAccount(page, retryCase.account);
      await expect(row(page, launch.title)).toBeVisible();
    },
    () => button(page, "Sign out").click(),
    async () => {
      await expect(signInLink(page)).toBeVisible();
      await noData();
    },
  ];
});

scenario(fac, "Confirmed creates and edits follow the account across devices", (page) => {
  let phone: Page;
  return [
    () => setup(page, crossDevice.account, ["launch-brief"]),
    async () => {
      await create(page, crossDevice.create);
      phone = await separate(page, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      await phone.goto(origin);
      await expect(signInLink(phone)).toBeVisible();
      await signIn(phone, crossDevice.account);
    },
    () => expect(row(phone, crossDevice.create.title)).toBeVisible(),
    async () => {
      await page.bringToFront();
      await action(page, "Edit", crossDevice.create.title).click();
      await fill(page, crossDevice.edit);
      await submit(page, "Save changes");
      await expect(dialog(page)).toBeHidden();
      await expect(row(page, crossDevice.edit.title)).toBeVisible();
      await phone.bringToFront();
      await reload(phone);
    },
    async () => {
      await expect(row(phone, crossDevice.edit.title)).toBeVisible();
      await expect(row(phone, crossDevice.create.title)).toHaveCount(0);
      await phone.context().close();
    },
  ];
});
