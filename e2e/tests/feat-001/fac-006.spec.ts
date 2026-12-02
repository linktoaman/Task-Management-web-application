import { test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { APIResponse, Page } from "@playwright/test";
import { attempt, expect, findSaved, list, origin, records, rehearsal, reload, request, row, approvedScenario, search, seededTask, separate, setup, signIn, taskPath, workspace, type Account, type Task } from "../../support/task-management";

const scenario = (...args: Parameters<typeof approvedScenario>) => test(...approvedScenario(...args));
const fac = "FAC-006";
const cases = records(fac);
const avery = cases["avery-private-list"];
const blair = cases["blair-private-list"];
const operatorBlock = rehearsal?.operator ? undefined : "Requires approved IT operator authorization, reset, and restricted audit access.";
const restoreBlock = rehearsal?.restore ? operatorBlock : "Requires approved retention policy, restricted evidence and an isolated restore control plane.";
const ordered = (tasks: Task[]) => [...tasks].sort((left, right) => left.id.localeCompare(right.id));
const tasksFor = (keys: string[]) => keys.map((key) => seededTask(key).task);
const snapshot = async (page: Page) => ordered(await list(page));

type Protection = "valid" | "missing" | "disallowed";
function operation(page: Page, name: string, task?: Task, protection?: Protection) {
  if (name === "list") return request(page, "GET", "/api/tasks");
  if (name === "create") return request(page, "POST", "/api/tasks", { title: "Synthetic rehearsal request" }, protection);
  if (name === "delete") return request(page, "DELETE", taskPath(task!.id), undefined, protection);
  return request(page, "PATCH", taskPath(task!.id), name === "edit"
    ? { title: "Synthetic rehearsal edit" } : { status: name === "complete" ? "Completed" : "Active" }, protection);
}

async function denied(response: APIResponse, privateTasks: Task[], statuses = [401, 403, 404]) {
  expect(statuses).toContain(response.status());
  const body = await response.text();
  for (const task of privateTasks) {
    expect(body).not.toContain(task.id);
    expect(body).not.toContain(task.title);
    if (task.description) expect(body).not.toContain(task.description);
  }
  expect(body).not.toMatch(/"tasks"\s*:|"has_tasks"\s*:|"due_date"\s*:/);
}

scenario(fac, "Separate company accounts see and find only their own tasks", (page) => {
  let other: Page;
  const views: { actor: Page; sample: typeof avery; unfiltered: string[] }[] = [];
  const assertUnfiltered = async (index: number) => {
    const { sample, unfiltered } = views[index];
    for (const task of tasksFor(sample.expectedTasks)) expect(unfiltered.some((text) => text.includes(task.title))).toBe(true);
    for (const task of tasksFor(sample.absentTasks)) expect(unfiltered.some((text) => text.includes(task.title))).toBe(false);
    expect(unfiltered).toHaveLength(sample.expectedTasks.length);
  };
  return [
    async () => {
      await setup(page, avery.account, avery.expectedTasks);
      other = await separate(page);
      await setup(other, blair.account, blair.expectedTasks);
    },
    async () => {
      for (const { actor, sample } of [{ actor: page, sample: avery }, { actor: other, sample: blair }]) {
        await actor.bringToFront();
        await reload(actor);
        views.push({ actor, sample, unfiltered: await actor.getByRole("rowheader").allTextContents() });
        await search(actor).fill(sample.emptySearch);
      }
    },
    () => assertUnfiltered(0),
    () => assertUnfiltered(1),
    async () => {
      for (const { actor, sample } of views) {
        await actor.bringToFront();
        await expect(actor.getByRole("rowheader")).toHaveCount(0);
        for (const task of tasksFor(sample.absentTasks)) {
          await expect(actor.getByText(task.title, { exact: true })).toBeHidden();
          if (task.description) await expect(actor.getByText(task.description, { exact: true })).toBeHidden();
        }
      }
      await other.context().close();
    },
  ];
});

scenario(fac, "Cross-account writes do not expose or change tasks", (page) => {
  const sample = cases["cross-owner-write-denial"];
  const actors = { avery: page } as Record<Account, Page>;
  const before = {} as Record<Account, Task[]>;
  const attempts: { response: APIResponse; nonexistent: APIResponse; privateTasks: Task[] }[] = [];
  return [
    async () => {
      await setup(page, avery.account, avery.expectedTasks);
      actors.blair = await separate(page);
      await setup(actors.blair, blair.account, blair.expectedTasks);
      before.avery = await snapshot(page);
      before.blair = await snapshot(actors.blair);
    },
    async () => {
      for (const item of sample.attempts) {
        const actor = actors[item.account as Account];
        const { metadata, task: seeded } = seededTask(item.task);
        const task = before[metadata.owner].find(({ title }) => title === seeded.title)!;
        for (const name of item.operations) attempts.push({
          response: await operation(actor, name, task),
          nonexistent: await operation(actor, name, { ...task, id: randomUUID() }),
          privateTasks: before[metadata.owner],
        });
      }
    },
    async () => {
      for (const { response, nonexistent, privateTasks } of attempts) {
        await denied(response, privateTasks, [403, 404]);
        expect(response.status()).toBe(nonexistent.status());
        expect(await response.json()).toEqual(await nonexistent.json());
      }
    },
    async () => {
      for (const key of sample.verifyLists) {
        const account = cases[key].account as Account;
        await actors[account].bringToFront();
        await reload(actors[account]);
        expect(await snapshot(actors[account])).toEqual(before[account]);
      }
      await actors.blair.context().close();
    },
  ];
});

scenario(fac, "Signed-out requests and writes without valid request protection are denied", (page) => {
  const signedOut = cases["signed-out-denial"];
  const csrf = cases["csrf-denial"];
  const responses: { response: APIResponse; status: number }[] = [];
  let before: Task[];
  const target = (name: string) => before.find(({ status }) => status === (name === "reopen" ? "Completed" : "Active"));
  return [
    async () => { await setup(page, csrf.account, csrf.tasks); before = await snapshot(page); },
    async () => {
      const guest = await separate(page);
      for (const name of signedOut.operations) responses.push({ response: await operation(guest, name, target(name)), status: 401 });
    },
    async () => {
      for (const condition of ["missing", "disallowed"] as const) {
        for (const name of csrf.operations) responses.push({ response: await operation(page, name, target(name), condition), status: 403 });
      }
    },
    async () => {
      for (const { response, status } of responses) await denied(response, before, [status]);
      expect(responses).toHaveLength(signedOut.operations.length + csrf.conditions.length * csrf.operations.length);
    },
    async () => { expect(await snapshot(page)).toEqual(before); },
  ];
});

scenario(fac, "Authorized offboarding revokes existing and fresh access", (page) => {
  const sample = cases.offboarding;
  const { operator, accountIds } = rehearsal!;
  const subject = sample.subject as Account;
  const principal = accountIds[subject];
  const path = `/ops/accounts/${principal}/revoke`;
  let drew: Page;
  let saved: Task;
  let response: APIResponse;
  return [
    async () => {
      await operator!.prepareEligibleDrew(origin);
      await setup(page, sample.expected.unaffectedAccount, avery.expectedTasks);
      drew = await separate(page);
      await setup(drew, subject, ["handover"]);
      saved = await findSaved(drew, seededTask("handover").task.title);
    },
    async () => { response = await request(page, "POST", path); },
    async () => {
      await denied(response, [saved], [403]);
      expect(await findSaved(drew, saved.title)).toEqual(saved);
    },
    async () => { response = await operator!.revoke(origin, principal); },
    async () => {
      await expect(response).toBeOK();
      expect(await response.json()).toMatchObject({ retention_started_at: expect.any(String) });
      const requestId = response.headers()["x-request-id"];
      expect(requestId).toBeTruthy();
      expect(await operator!.audit(requestId)).toMatchObject({ operation: "account_revocation", outcome: "recorded", requestId });
    },
    async () => {
      await denied(await operation(drew, "list"), [saved], [401]);
      await denied(await operation(drew, "edit", saved), [saved], [401]);
      const fresh = await separate(page);
      try {
        await fresh.goto(origin);
        await attempt(fresh, subject);
        await expect(fresh.getByRole("heading", { name: /unable to sign in/i })).toBeVisible();
        await denied(await operation(fresh, "list"), [saved], [401]);
      } finally { await fresh.context().close(); }
    },
    async () => {
      await page.bringToFront();
      await reload(page);
      for (const task of tasksFor(avery.expectedTasks)) await expect(row(page, task.title)).toBeVisible();
      await drew.context().close();
    },
  ];
}, operatorBlock);

scenario(fac, "Retention and isolated restore do not bring back deleted tasks or revoked access", (page) => {
  const sample = cases["retention-and-restore"];
  const { operator, restore, accountIds } = rehearsal!;
  const subject = sample.postBackupChanges.revokedAccount as Account;
  let isolatedOrigin: string;
  let liveFingerprint: string;
  let drew: Page;
  let other: Page;
  let restored: Page;
  let retained: Task;
  let removed: Task;
  let purged: Task;
  let evidence: Awaited<ReturnType<NonNullable<typeof restore>["process"]>>;
  return [
    async () => {
      ({ isolatedOrigin } = await restore!.approve(origin));
      expect(new URL(isolatedOrigin).protocol).toBe("https:");
      expect(new URL(isolatedOrigin).origin).not.toBe(new URL(origin).origin);
      await operator!.prepareEligibleDrew(origin);
    },
    async () => {
      await setup(page, avery.account, avery.expectedTasks);
      other = await separate(page);
      await setup(other, blair.account, blair.expectedTasks);
      drew = await separate(page);
      await setup(drew, subject, ["handover"]);
      retained = await findSaved(page, seededTask(sample.expected.retainedTask).task.title);
      removed = await findSaved(page, seededTask(sample.postBackupChanges.deletedTask).task.title);
      purged = await findSaved(drew, seededTask("handover").task.title);
      await restore!.backup();
      await expect(await request(page, "DELETE", taskPath(removed.id))).toBeOK();
      await expect(await operator!.revoke(origin, accountIds[subject])).toBeOK();
    },
    async () => { await restore!.makeEligible(accountIds[subject]); },
    async () => {
      liveFingerprint = await restore!.liveFingerprint();
      evidence = await restore!.process();
    },
    async () => {
      expect(evidence.purgedTaskIds).toContain(purged.id);
      expect(evidence.purgedTaskIds).not.toContain(retained.id);
      expect(evidence.retainedTaskIds).toContain(retained.id);
    },
    async () => {
      restored = await separate(page);
      const response = await request(restored, "GET", "/api/tasks", undefined, "valid", isolatedOrigin);
      await denied(response, [retained, removed, purged], [403, 503]);
      const entry = await request(restored, "GET", "/", undefined, "valid", isolatedOrigin);
      expect([403, 503]).toContain(entry.status());
    },
    async () => { await restore!.verify(); },
    async () => {
      await signIn(restored, avery.account, isolatedOrigin);
      const after = await list(restored, isolatedOrigin);
      expect(after).toContainEqual(retained);
      for (const key of sample.expected.absentTasks) expect(after.map(({ title }) => title)).not.toContain(seededTask(key).task.title);
    },
    async () => {
      const blairRestored = await separate(page);
      const drewRestored = await separate(page);
      try {
        await signIn(blairRestored, sample.expected.unauthorizedAccount, isolatedOrigin);
        const tasks = await list(blairRestored, isolatedOrigin);
        expect(tasks.some(({ id }) => [retained.id, removed.id].includes(id))).toBe(false);
        await drewRestored.goto(isolatedOrigin);
        await attempt(drewRestored, sample.expected.revokedAccessStillDenied);
        await expect(workspace(drewRestored)).toBeHidden();
        await denied(await request(drewRestored, "GET", "/api/tasks", undefined, "valid", isolatedOrigin), [purged], [401]);
      } finally {
        await blairRestored.context().close();
        await drewRestored.context().close();
      }
    },
    async () => {
      expect(await restore!.liveFingerprint()).toBe(liveFingerprint);
      await expect(await request(page, "GET", "/health")).toBeOK();
      await other.context().close();
      await drew.context().close();
      await restored.context().close();
    },
  ];
}, restoreBlock);
