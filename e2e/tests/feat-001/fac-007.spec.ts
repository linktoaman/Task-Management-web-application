import { test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { action, button, createButton, dialog, expect, field, fieldError, records, rehearsal, row, approvedScenario, search, separate, setup, status, statusControl, submit, workspace, type Viewport } from "../../support/task-management";

const scenario = (...args: Parameters<typeof approvedScenario>) => test(...approvedScenario(...args));
const fac = "FAC-007";
const cases = records(fac);
const mobileJourney = cases["approved-viewport-journey"];
const keyboardJourney = cases["desktop-keyboard-journey"];
const approvedMatrix = (keys: ("desktopBrowserViewports" | "mobileBrowserViewports")[]) => keys.flatMap((key) => rehearsal?.viewports?.[key] ?? []);
const desktop = rehearsal?.viewports?.desktopBrowserViewports ?? [];
const mobile = rehearsal?.viewports?.mobileBrowserViewports ?? [];
const supported = (sizes: Viewport[]) => sizes.length > 0 && sizes.every(({ browser, width, height }) => browser === "chromium" && Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0);
const viewBlock = supported(desktop) && supported(mobile) ? undefined : "Requires the approved desktop and mobile viewport matrix on Chromium; no viewport defaults are substituted.";
const keyboardBlock = supported(desktop) ? undefined : "Requires an approved desktop Chromium viewport.";
const editedDescription = "Updated during the task journey";

async function geometry(control: Locator) {
  await expect(control).toBeVisible();
  await control.scrollIntoViewIfNeeded();
  return control.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    let clipped = bounds.left < -1 || bounds.right > innerWidth + 1 || bounds.top < -1 || bounds.bottom > innerHeight + 1;
    for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      const frame = ancestor.getBoundingClientRect();
      if (/auto|hidden|clip|scroll/.test(style.overflowX) && (bounds.left < frame.left - 1 || bounds.right > frame.right + 1)) clipped = true;
      if (/auto|hidden|clip|scroll/.test(style.overflowY) && (bounds.top < frame.top - 1 || bounds.bottom > frame.bottom + 1)) clipped = true;
    }
    return { clipped, horizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  });
}

scenario(fac, "The task journey fits agreed desktop and mobile viewports", (page) => {
  const sizeCases = approvedMatrix(mobileJourney.matrixFrom);
  const pages: Page[] = [];
  const observations: { control: string; clipped: boolean; horizontalScroll: boolean }[] = [];
  const title = mobileJourney.title;
  const measure = async (name: string, control: Locator) => observations.push({ control: name, ...await geometry(control) });
  return [
    async () => {
      for (const size of sizeCases) {
        const actor = pages.length === 0 ? page : await separate(page);
        pages.push(actor);
        await actor.setViewportSize({ width: size.width, height: size.height });
        await actor.bringToFront();
        await setup(actor, mobileJourney.account);
      }
    },
    async () => {
      for (const actor of pages) {
        await actor.bringToFront();
        await measure("list", actor.getByRole("heading", { name: "Task list" }));
        await measure("create", createButton(actor));
        await createButton(actor).click();
        for (const name of ["title", "description", "due_date", "priority"] as const) await measure(name, field(actor, name));
        await measure("submit", button(dialog(actor), "Create task"));
        await field(actor, "title").fill(title);
        await submit(actor, "Create task");
        await expect(row(actor, title)).toBeVisible();
        await measure("edit", action(actor, "Edit", title));
        await action(actor, "Edit", title).click();
        await field(actor, "description").fill(editedDescription);
        await submit(actor, "Save changes");
        await measure("search", search(actor));
        await search(actor).fill(title);
        await status(actor, "Active");
        await expect(row(actor, title).getByText(editedDescription, { exact: true })).toBeVisible();
        await measure("complete", action(actor, "Complete", title));
        await action(actor, "Complete", title).click();
        await expect(row(actor, title)).toHaveCount(0);
        await status(actor, "Completed");
        await measure("reopen", action(actor, "Reopen", title));
        await action(actor, "Reopen", title).click();
        await expect(row(actor, title)).toHaveCount(0);
        await status(actor, "Active");
        await measure("delete", action(actor, "Delete", title));
        await action(actor, "Delete", title).click();
        await measure("confirmation", dialog(actor).getByText(/permanent and cannot be undone/i));
        await measure("confirm delete", button(dialog(actor), "Delete permanently"));
        await submit(actor, "Delete permanently");
        await expect(row(actor, title)).toHaveCount(0);
      }
    },
    async () => {
      expect(observations).toHaveLength(sizeCases.length * 14);
      for (const item of observations) {
        expect(item.clipped, item.control).toBe(mobileJourney.expected.controlsClipped);
        expect(item.horizontalScroll, item.control).toBe(mobileJourney.expected.horizontalPageScrolling);
      }
    },
    async () => {
      for (const actor of pages) {
        await actor.bringToFront();
        await createButton(actor).click();
        await submit(actor, "Create task");
        await fieldError(actor, "title", /enter a valid title/i);
        expect(await geometry(dialog(actor).getByText(/enter a valid title/i))).toEqual({ clipped: false, horizontalScroll: false });
        await submit(actor, "Cancel");
        if (actor !== page) await actor.context().close();
      }
    },
  ];
}, viewBlock);

async function visibleFocus(control: Locator) {
  await expect(control).toBeFocused();
  await expect(control).toBeVisible();
  await expect.poll(() => control.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.matches(":focus-visible") && ((style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || style.boxShadow !== "none");
  })).toBe(true);
}

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let count = 0; count < 40; count++) {
    if (await target.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await visibleFocus(target);
}

async function activate(page: Page, control: Locator) {
  await tabTo(page, control);
  await page.keyboard.press("Enter");
}

async function keyboardStatus(page: Page, value: string) {
  const selector = page.getByRole("combobox", { name: /status/i });
  await expect(selector.or(statusControl(page, value))).toBeVisible();
  if (await selector.isVisible()) {
    await tabTo(page, selector);
    const options = selector.getByRole("option", { includeHidden: true });
    const index = (await options.allTextContents()).findIndex((label) => label.trim() === value);
    expect(index, `Status option ${value}`).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Home");
    for (let step = 0; step < index; step++) await page.keyboard.press("ArrowDown");
    const expectedValue = await options.nth(index).evaluate((option) => (option as HTMLOptionElement).value);
    await expect(selector).toHaveValue(expectedValue);
  } else await activate(page, statusControl(page, value));
}

scenario(fac, "A desktop keyboard and screen reader user can manage a task and keep track of focus", (page) => {
  const title = keyboardJourney.title;
  const sequence = () => [field(page, "title"), field(page, "description"), field(page, "due_date"), field(page, "priority"), button(dialog(page), "Cancel"), button(dialog(page), "Create task")];
  const deleteTrigger = () => action(page, "Delete", title);
  const focused = () => page.locator(":focus");
  return [
    async () => {
      const [{ width, height }] = approvedMatrix(keyboardJourney.matrixFrom);
      await page.setViewportSize({ width, height });
      await setup(page, keyboardJourney.account);
    },
    async () => {
      await activate(page, createButton(page));
      await visibleFocus(field(page, "title"));
      for (const next of sequence().slice(1)) { await page.keyboard.press("Tab"); await visibleFocus(next); }
      for (const previous of sequence().slice(0, -1).reverse()) { await page.keyboard.press("Shift+Tab"); await visibleFocus(previous); }
    },
    async () => {
      await visibleFocus(field(page, "title"));
      for (const key of ["Shift+Tab", "Tab"]) {
        await page.keyboard.press(key);
        await expect(dialog(page).locator(":focus")).toHaveCount(1);
        await visibleFocus(dialog(page).locator(":focus"));
      }
    },
    async () => {
      const labels = ["Title", "Description (optional)", "Due date (optional)", "Priority"];
      for (const [index, name] of (["title", "description", "due_date", "priority"] as const).entries()) await expect(field(page, name)).toHaveAccessibleName(labels[index]);
    },
    () => activate(page, button(dialog(page), "Create task")),
    async () => {
      await fieldError(page, "title", /enter a valid title/i);
      await visibleFocus(field(page, "title"));
      await page.keyboard.type(title);
      await expect(field(page, "title")).toHaveValue(title);
    },
    async () => {
      await activate(page, button(dialog(page), "Create task"));
      await expect(row(page, title)).toBeVisible();
      await activate(page, action(page, "Edit", title));
      await tabTo(page, field(page, "description"));
      await page.keyboard.type(editedDescription);
      await activate(page, button(dialog(page), "Save changes"));
      await expect(dialog(page)).toBeHidden();
      await tabTo(page, search(page));
      await page.keyboard.type(title);
      await keyboardStatus(page, "Active");
      await activate(page, action(page, "Complete", title));
      await expect(row(page, title)).toHaveCount(0);
      await keyboardStatus(page, "Completed");
      await activate(page, action(page, "Reopen", title));
      await expect(row(page, title)).toHaveCount(0);
      await keyboardStatus(page, "Active");
    },
    async () => {
      await expect(row(page, title).getByText(editedDescription, { exact: true })).toBeVisible();
      await expect(row(page, title).getByText("Active", { exact: true })).toBeVisible();
      await visibleFocus(focused());
    },
    async () => {
      await activate(page, deleteTrigger());
      await visibleFocus(button(dialog(page), "Cancel"));
      await page.keyboard.press("Escape");
    },
    async () => { await expect(row(page, title)).toBeVisible(); await visibleFocus(deleteTrigger()); },
    async () => { await activate(page, deleteTrigger()); await activate(page, button(dialog(page), "Delete permanently")); },
    async () => {
      await expect(dialog(page)).toBeHidden();
      await expect(row(page, title)).toHaveCount(0);
      await visibleFocus(focused());
      await expect(focused()).toBeEnabled();
      await page.keyboard.press("Tab");
      await visibleFocus(focused());
      await expect(workspace(page)).toBeVisible();
    },
  ];
}, keyboardBlock);
