import type { Locator, Page } from "@playwright/test";
import { apply, assertCase, assertCriteria, button, cases, clearAll, count, countText, desktop, empty, expect, mobile, priority, queryCase, scenario, searchRehearsal, setup, signIn, status, supported, taskList, test, titleSearch } from "../../support/search-filter";

const fac = "FAC-004";
const records = cases(fac);
const layout = records["approved-screen-recovery"];
const keyboard = records["desktop-keyboard-recovery"];
const [combined, unmatched, unfiltered] = layout.querySequence.map(queryCase);
const [keyboardUnmatched, withoutPriority, keyboardUnfiltered] = keyboard.querySequence.map(queryCase);

const controls = (page: Page) => [titleSearch(page), status(page), priority(page), clearAll(page)];

async function fits(page: Page, elements: Locator[]) {
  await expect.poll(() => page.evaluate(() => document.scrollingElement!.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  for (const element of elements) {
    await expect(element).toBeVisible();
    await expect.poll(() => element.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.left < -1 || rect.right > document.documentElement.clientWidth + 1) return false;
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX === "visible") continue;
        const bounds = parent.getBoundingClientRect();
        if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1) return false;
      }
      return true;
    })).toBe(true);
  }
}

test(...scenario(fac, "Search and recovery fit on approved mobile and desktop screens", (_page, openPage) => {
  const pages: Page[] = [];
  return [
    async () => {
      const matrix = layout.matrixFrom.flatMap((key: string) => key === "desktopBrowserViewports" ? desktop : mobile);
      for (const { width, height } of matrix) {
        const page = await openPage({ viewport: { width, height } });
        pages.push(page);
        if (pages.length === 1) await setup(page, layout.account);
        else await signIn(page, layout.account);
      }
    },
    async () => { for (const page of pages) await apply(page, combined.criteria); },
    async () => {
      for (const page of pages) {
        await assertCase(page, combined);
        await fits(page, [...controls(page), taskList(page).getByRole("rowheader")]);
        for (const control of controls(page)) await expect(control).toBeEnabled();
      }
    },
    async () => { for (const page of pages) await apply(page, { query: unmatched.criteria.query }); },
    async () => {
      for (const page of pages) {
        await assertCase(page, unmatched);
        await fits(page, [...controls(page), empty(page, unmatched.emptyState)]);
        await expect(clearAll(page)).toBeEnabled();
      }
    },
    async () => { for (const page of pages) await clearAll(page).click(); },
    async () => {
      for (const page of pages) {
        await assertCriteria(page, unfiltered.criteria);
        await assertCase(page, unfiltered);
        await fits(page, controls(page).slice(0, 3));
      }
    },
  ];
}, !supported(desktop) || !supported(mobile) ? "Requires the approved mobile and desktop viewport matrix for the configured Chromium project." : undefined));

async function visibleFocus(page: Page, target = page.locator(":focus-visible")) {
  await expect(target).toBeFocused();
  await expect.poll(() => target.evaluate((node) => {
    const style = getComputedStyle(node);
    return node.matches(":focus-visible") && !["none", "hidden"].includes(style.outlineStyle) && parseFloat(style.outlineWidth) > 0;
  })).toBe(true);
}

async function tabTo(page: Page, target: Locator) {
  for (let press = 0; press < 25; press++) {
    await page.keyboard.press("Tab");
    if ((await page.locator(":focus-visible").count()) > 0) await visibleFocus(page);
    if (await target.evaluate((node) => node === document.activeElement)) break;
  }
  await visibleFocus(page, target);
}

test(...scenario(fac, "Keyboard users can change and clear restrictions and receive feedback", (page) => {
  const removePriority = button(page, `Clear Priority: ${keyboardUnmatched.criteria.priority}`);
  return [
    async () => {
      const { width, height } = desktop[0];
      await page.setViewportSize({ width, height });
      await setup(page, keyboard.account);
    },
    async () => {
      await tabTo(page, titleSearch(page));
      await page.keyboard.type(keyboardUnmatched.criteria.query);
      await visibleFocus(page, titleSearch(page));
      await tabTo(page, status(page));
      await page.keyboard.press("End");
      await visibleFocus(page, status(page));
      await tabTo(page, priority(page));
      await page.keyboard.press("End");
      await visibleFocus(page, priority(page));
      await tabTo(page, clearAll(page));
    },
    async () => {
      await assertCriteria(page, keyboardUnmatched.criteria);
      await expect(titleSearch(page)).toHaveAccessibleName("Search by title");
      await expect(status(page)).toHaveAccessibleName("Status");
      await expect(priority(page)).toHaveAccessibleName("Priority");
      await expect(clearAll(page)).toHaveAccessibleName("Clear all");
      await expect(removePriority).toHaveAccessibleName(`Clear Priority: ${keyboardUnmatched.criteria.priority}`);
      await visibleFocus(page, clearAll(page));
    },
    async () => {
      await assertCase(page, keyboardUnmatched);
      await expect(taskList(page).getByRole("status").filter({ has: empty(page, keyboardUnmatched.emptyState) })).toBeVisible();
      expect(await searchRehearsal!.accessibilitySetup!.verifyNoMatchFeedback(page)).toBe(true);
    },
    async () => {
      await page.keyboard.press("Shift+Tab");
      await visibleFocus(page, removePriority);
      await page.keyboard.press("Enter");
    },
    async () => { await assertCriteria(page, withoutPriority.criteria); await assertCase(page, withoutPriority); await visibleFocus(page, priority(page)); },
    async () => { await tabTo(page, clearAll(page)); await page.keyboard.press("Enter"); },
    async () => {
      await visibleFocus(page, titleSearch(page));
      await assertCase(page, keyboardUnfiltered);
      await expect(count(page, countText(keyboardUnfiltered))).toBeVisible();
    },
  ];
}, !supported(desktop) || !searchRehearsal?.accessibilitySetup?.approvalReference ? "Requires the approved Chromium desktop matrix and accessibility feedback setup." : undefined));
