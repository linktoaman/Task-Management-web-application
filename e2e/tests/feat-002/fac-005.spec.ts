import { action, dialog, field } from "../../support/task-management";
import { apply, assertCase, assertCriteria, assertTasks, button, cases, count, countText, delay, empty, expect, prepare, queryCase, scenario, setup, signIn, signOut, task, test } from "../../support/search-filter";

const fac = "FAC-005";
const records = cases(fac);
const completion = records["complete-and-reopen"];

test(...scenario(fac, "Completing or reopening a task refreshes results without clearing criteria", (page) => {
  const title = task(completion.task).title;
  const completed = { ...completion.initialCriteria, status: completion.switchStatusTo };
  return [
    async () => {
      await setup(page, completion.account);
      await apply(page, completion.initialCriteria);
      await assertTasks(page, completion.expectedInitialTasks);
    },
    () => action(page, "Complete", title).click(),
    async () => {
      await expect(empty(page, "No matching tasks")).toBeVisible();
      await assertTasks(page, completion.expectedAfterComplete);
      await assertCriteria(page, completion.initialCriteria);
    },
    () => apply(page, { status: completed.status }),
    () => assertTasks(page, completion.expectedAfterStatusChange),
    () => action(page, "Reopen", title).click(),
    async () => {
      await assertTasks(page, completion.expectedAfterReopen);
      await assertCriteria(page, completed);
    },
  ];
}));

for (const [key, title] of [
  ["rename-matching-task", "Renaming a matching task refreshes results under the same criteria"],
  ["delete-matching-task", "Deleting a matching task refreshes results under the same criteria"],
]) {
  const mutation = records[key];
  const initial = queryCase(mutation.queryCase);
  test(...scenario(fac, title, (page) => [
    async () => {
      await setup(page, initial.account);
      await apply(page, initial.criteria);
      await assertCase(page, initial);
    },
    async () => {
      const currentTitle = task(mutation.task).title;
      if (mutation.edit) {
        await action(page, "Edit", currentTitle).click();
        await field(page, "title").fill(mutation.edit.title);
        await button(dialog(page), "Save changes").click();
      } else {
        await action(page, "Delete", currentTitle).click();
        await button(dialog(page), "Delete permanently").click();
      }
    },
    async () => {
      await assertCase(page, { expectedTasks: mutation.expectedTasks, emptyState: mutation.emptyState });
      await assertCriteria(page, initial.criteria);
      await expect(count(page, countText({ ...mutation, criteria: initial.criteria }))).toBeVisible();
    },
  ]));
}

for (const [key, title] of [
  ["newer-selection-wins", "A slow search cannot replace the results of a newer search"],
  ["new-account-wins", "A slow search cannot show the previous account's tasks"],
]) {
  const order = records[key];
  const initial = queryCase(order.requestOrder[0]);
  const final = queryCase(order.expectedFinalQueryCase);
  const accountChanges = initial.account !== final.account;
  test(...scenario(fac, title, (page, openPage) => {
    let slow: Awaited<ReturnType<typeof delay>>;
    return [
      async () => {
        if (accountChanges) await prepare(await openPage(), final.account);
        await setup(page, initial.account);
        slow = await delay(page, initial.criteria);
        await apply(page, initial.criteria);
        await slow.captured;
      },
      async () => {
        if (accountChanges) {
          await signOut(page);
          await signIn(page, final.account);
        } else {
          await apply(page, { query: final.criteria.query });
        }
        await assertCase(page, final);
      },
      () => slow.release(),
      async () => {
        await assertCriteria(page, final.criteria);
        await assertCase(page, final);
        await expect(count(page, countText(final))).toBeVisible();
      },
    ];
  }));
}
