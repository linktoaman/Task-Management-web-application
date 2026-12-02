import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type APIResponse, type BrowserContext, type BrowserContextOptions, type Locator, type Page, type Route } from "@playwright/test";

export { expect };
export type Account = "avery" | "blair" | "casey" | "drew";
export type Task = { id: string; title: string; description: string | null; due_date: string | null; priority: string; status: string };
export type Draft = Partial<Omit<Task, "id" | "status">>;
export type Viewport = { width: number; height: number; browser: string };
export interface Rehearsal {
  accountIds: Record<Account, string>;
  completeCompanySignIn(page: Page, account: Account, outcome: "accept" | "decline"): Promise<void>;
  viewports?: { desktopBrowserViewports: Viewport[]; mobileBrowserViewports: Viewport[] };
  operator?: {
    revoke(origin: string, principalId: string): Promise<APIResponse>;
    audit(requestId: string): Promise<{ operation: string; outcome: string; requestId: string }>;
    prepareEligibleDrew(origin: string): Promise<void>;
  };
  restore?: {
    approve(liveOrigin: string): Promise<{ liveFingerprint: string; isolatedOrigin: string }>;
    backup(): Promise<void>;
    makeEligible(principalId: string): Promise<void>;
    process(): Promise<{ purgedTaskIds: string[]; retainedTaskIds: string[] }>;
    verify(): Promise<void>;
    liveFingerprint(): Promise<string>;
  };
}

const seed = JSON.parse(readFileSync(resolve(__dirname, "../fixtures/feat-001-task-management.seed.json"), "utf8"));
const feature = readFileSync(resolve(__dirname, "../features/feat-001-task-management.feature"), "utf8");
export const origin = process.env.TASK_E2E_REHEARSAL_ORIGIN || "";
const adapter = resolve(__dirname, "../.tmp/task-rehearsal.cjs");
export const rehearsal: Rehearsal | undefined = origin && process.env.TASK_E2E_ISOLATED_SYNTHETIC === "1" && existsSync(adapter) ? require(adapter) : undefined;

export function records(fac: string) {
  const groups = [seed.accounts, seed.tasks, seed.signInCases, seed.inputCases, seed.listCases, seed.requestFailureCases, seed.accessCases, seed.operationalCases, seed.journeyCases];
  return Object.fromEntries(seed.scenarios[fac].map((key: string) => {
    const record = groups.find((group) => Object.hasOwn(group, key))?.[key];
    if (!record) throw new Error(`Missing seed record ${fac}/${key}`);
    return [key, record];
  }));
}

export function seededTask(key: string) {
  return seed.tasks[key] as { task: Task; metadata: { owner: Account } };
}

type Step = () => Promise<unknown>;
const extraContexts = new WeakMap<Page, BrowserContext[]>();

export async function separate(page: Page, options?: BrowserContextOptions) {
  const context = await page.context().browser()!.newContext(options);
  extraContexts.get(page)!.push(context);
  return context.newPage();
}

export function approvedScenario(fac: string, title: string, plan: (page: Page) => Step[], block?: string) {
  const section = feature.split(/\n\s*@FEAT-001 /).slice(1).find((part) => part.startsWith(`@${fac}\n  Scenario: ${title}\n`));
  if (!section) throw new Error(`Unapproved scenario: ${fac} ${title}`);
  const names = section.match(/^\s+(?:Given|When|Then|And|But) .+$/gm)?.map((line) => line.trim()) ?? [];
  const reason = !rehearsal ? "Requires approved isolated HTTPS deployment, company tenant and synthetic accounts; SQLite is unsupported." : block;
  const annotation = reason ? { type: "skip", description: reason } : undefined;
  const run = async ({ page }: { page: Page }) => {
    test.setTimeout(120000);
    expect(new URL(origin).protocol).toBe("https:");
    const steps = plan(page);
    expect(steps, "One callback for each approved Gherkin step").toHaveLength(names.length);
    const contexts: BrowserContext[] = [];
    extraContexts.set(page, contexts);
    try {
      for (const [index, name] of names.entries()) await test.step(name, steps[index]);
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
      extraContexts.delete(page);
    }
  };
  return [title, { tag: ["@FEAT-001", `@${fac}`], annotation }, run] as const;
}

export const signInLink = (page: Page) => page.getByRole("link", { name: /sign in with your company account/i });
export const workspace = (page: Page) => page.getByRole("heading", { name: "My tasks" });
export const dialog = (page: Page) => page.getByRole("dialog");
export const row = (page: Page, title: string) => page.getByRole("row").filter({ has: page.getByText(title, { exact: true }) });
export const button = (parent: Page | Locator, name: string | RegExp) => parent.getByRole("button", { name, exact: typeof name === "string" });
export const field = (page: Page, name: keyof Draft) => dialog(page).getByLabel({ title: "Title", description: "Description (optional)", due_date: "Due date (optional)", priority: "Priority" }[name], { exact: true });
export const action = (page: Page, label: string, title: string) => button(row(page, title), `${label} ${title}`);
export const createButton = (page: Page) => button(page.getByRole("region", { name: "My tasks" }), "Create task").first();
export const search = (page: Page) => page.getByRole("searchbox", { name: /search/i }).or(page.getByRole("textbox", { name: /search/i }));
export const statusControl = (page: Page, status: string) => page.getByRole("button", { name: status, exact: true }).or(page.getByRole("tab", { name: status, exact: true }));
export async function status(page: Page, value: string) {
  const select = page.getByRole("combobox", { name: /status/i });
  await expect(select.or(statusControl(page, value))).toBeVisible();
  if (await select.isVisible()) await select.selectOption({ label: value });
  else await statusControl(page, value).click();
}

export async function attempt(page: Page, account: Account, outcome: "accept" | "decline" = "accept", start = signInLink(page)) {
  await start.click();
  await rehearsal!.completeCompanySignIn(page, account, outcome);
}

export async function verifyAccount(page: Page, account: Account, service = origin) {
  const response = await request(page, "GET", "/auth/session", undefined, "valid", service);
  await expect(response).toBeOK();
  const expectedId = rehearsal!.accountIds[account];
  expect(expectedId, `Approved principal binding for ${account}`).toBeTruthy();
  expect(await response.json()).toMatchObject({ account_id: expectedId });
}

export async function signIn(page: Page, account: Account, service = origin) {
  await page.goto(service);
  await attempt(page, account);
  await verifyAccount(page, account, service);
  await expect(workspace(page)).toBeVisible();
}

export async function reload(page: Page) {
  await page.reload();
  await expect(workspace(page)).toBeVisible();
}

export function request(page: Page, method: string, path: string, data?: unknown, protection: "valid" | "missing" | "disallowed" = "valid", service = origin) {
  const headers: Record<string, string> = {};
  if (method !== "GET") {
    headers.Origin = protection === "disallowed" ? "https://disallowed.invalid" : new URL(service).origin;
    if (protection !== "missing") headers["X-CSRF-Protection"] = "1";
  }
  if (method === "POST" && path === "/api/tasks") headers["Idempotency-Key"] = randomUUID();
  return page.request.fetch(new URL(path, service).href, { method, data, headers, maxRedirects: 0 });
}

export async function list(page: Page, service = origin): Promise<Task[]> {
  const response = await request(page, "GET", "/api/tasks", undefined, "valid", service);
  await expect(response).toBeOK();
  return (await response.json()).tasks;
}

export const taskPath = (id: string) => `/api/tasks/${encodeURIComponent(id)}`;
export function savedValues({ title, description, due_date, priority, status }: Task) {
  return { title, description, due_date, priority, status };
}

export async function reset(page: Page, account: Account, keys: string[]) {
  await verifyAccount(page, account);
  for (const { id } of await list(page)) await expect(await request(page, "DELETE", taskPath(id))).toBeOK();
  for (const key of keys) {
    const { task, metadata } = seededTask(key);
    expect(metadata.owner).toBe(account);
    const { status: target, ...data } = savedValues(task);
    const response = await request(page, "POST", "/api/tasks", data);
    expect(response.status()).toBe(201);
    if (target === "Completed") await expect(await request(page, "PATCH", taskPath((await response.json()).id), { status: target })).toBeOK();
  }
}

export async function setup(page: Page, account: Account, keys: string[] = []) {
  await signIn(page, account);
  await reset(page, account, keys);
  await reload(page);
}

export async function findSaved(page: Page, title: string) {
  const task = (await list(page)).find((record) => record.title === title);
  expect(task, `Saved record: ${title}`).toBeDefined();
  return task!;
}

export async function fill(page: Page, data: Draft) {
  for (const [name, value] of Object.entries(data) as [keyof Draft, string | null][]) {
    if (name === "priority") await field(page, name).selectOption({ label: value! });
    else await field(page, name).fill(value ?? "");
  }
}

export async function draftValues(page: Page, data: Draft) {
  for (const [name, value] of Object.entries(data) as [keyof Draft, string | null][]) await expect(field(page, name)).toHaveValue(value ?? "");
}

export async function fieldError(page: Page, name: keyof Draft, message: RegExp) {
  await expect(field(page, name)).toHaveAttribute("aria-invalid", "true");
  await expect(field(page, name)).toHaveAccessibleDescription(message);
  await expect(dialog(page).getByText(message)).toBeVisible();
}

export const submit = (page: Page, label: string) => button(dialog(page), label).click();
export async function create(page: Page, data: Draft) {
  await createButton(page).click();
  await fill(page, data);
  await submit(page, "Create task");
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, data.title!)).toBeVisible();
}

export async function details(page: Page, data: Omit<Task, "id">) {
  const item = row(page, data.title);
  await expect(item).toBeVisible();
  const header = item.getByRole("rowheader");
  await expect(header).toHaveText(data.description ? [data.title, data.description].join("") : data.title);
  await expect(item.getByText(data.priority, { exact: true })).toBeVisible();
  await expect(item.getByText(data.status, { exact: true })).toBeVisible();
  const date = data.due_date ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(data.due_date)) : "—";
  await expect(item.getByRole("cell", { name: date, exact: true })).toBeVisible();
}

export async function intercept(page: Page, pathname: string, method: string, response: { status: number; body?: unknown }) {
  const match = (url: URL) => url.origin === new URL(origin).origin && url.pathname === pathname;
  const handler = (route: Route) => route.request().method() === method
    ? route.fulfill({ status: response.status, json: response.body ?? { detail: "Unavailable" } })
    : route.fallback();
  await page.route(match, handler);
  return () => page.unroute(match, handler);
}
