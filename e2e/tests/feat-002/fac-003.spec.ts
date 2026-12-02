import type { Page, Response } from "@playwright/test";
import { request } from "../../support/task-management";
import { apply, assertCase, cases, count, countText, expect, matches, scenario, searchRehearsal, setup, signOut, task, taskList, test } from "../../support/search-filter";

const fac = "FAC-003";
const records = cases(fac);
const combined = records["combined-report"];
const blairCombined = records["blair-combined"];
const blairUnmatched = records["blair-unmatched"];
const caseyFiltered = records["empty-workspace-filtered"];
const privacy = records["private-search-diagnostics"];
const fault = records[privacy.failedSearchCase];
const denied = records["signed-out-search"];

async function assertScoped(page: Page, record: typeof combined) {
  await assertCase(page, record);
  await expect(count(page, countText(record))).toBeVisible();
}

test(...scenario(fac, "Matching tasks and counts belong only to the signed-in account", (avery, openPage) => {
  let blair: Page;
  let casey: Page;
  return [
    async () => {
      blair = await openPage();
      await setup(avery, combined.account);
      await setup(blair, blairCombined.account);
    },
    async () => { await apply(avery, combined.criteria); await apply(blair, blairCombined.criteria); },
    () => assertScoped(avery, combined),
    () => assertScoped(blair, blairCombined),
    () => apply(blair, { query: blairUnmatched.criteria.query }),
    () => assertScoped(blair, blairUnmatched),
    async () => { casey = await openPage(); await setup(casey, caseyFiltered.account); await apply(casey, caseyFiltered.criteria); },
    () => assertScoped(casey, caseyFiltered),
  ];
}));

test(...scenario(fac, "Failed and signed-out searches do not disclose private information", (page) => {
  const diagnostics = searchRehearsal!.diagnostics!;
  const successful = records[privacy.successfulQueryCase];
  const criteria = records[fault.queryCase].criteria;
  let success: Response;
  let failure: Response;
  let signedOutResponse: Awaited<ReturnType<typeof request>>;
  let restoreStorage: () => Promise<void>;
  const privateTerms = [privacy.forbiddenQuery, ...privacy.forbiddenTaskContentsFrom.flatMap((key: string) => [task(key).title, task(key).description].filter(Boolean))];
  const verifyRedaction = (content: string, source: string) => {
    const lower = content.toLowerCase();
    expect(privateTerms.some((term: string) => lower.includes(term.toLowerCase()) || lower.includes(encodeURIComponent(term).toLowerCase())), `${source} must omit private search and task contents`).toBe(false);
  };
  const responseForSearch = () => page.waitForResponse((response) => matches(criteria)(new URL(response.url())));
  return [
    async () => {
      await setup(page, successful.account);
      const response = responseForSearch();
      await apply(page, successful.criteria);
      success = await response;
      expect(success.ok()).toBe(true);
      await assertScoped(page, successful);
    },
    async () => { restoreStorage = await diagnostics.armNextStorageReadFailure(successful.account, criteria); },
    async () => {
      try {
        await apply(page, { query: "" });
        const response = responseForSearch();
        await apply(page, { query: criteria.query });
        failure = await response;
      } finally {
        await restoreStorage();
      }
    },
    async () => {
      expect(failure.status()).toBe(fault.expectedServiceResponse.status);
      const payload = await failure.json();
      verifyRedaction(JSON.stringify(payload), "Service error body");
      for (const field of fault.resultFieldsAbsent) expect(payload).not.toHaveProperty(field);
      expect(payload).toEqual(fault.expectedServiceResponse.body);
    },
    async () => {
      verifyRedaction(JSON.stringify(await failure.allHeaders()), "Service error headers");
      const alert = taskList(page).getByRole("alert");
      await expect(alert).toBeVisible();
      verifyRedaction(await alert.innerText(), "Workspace error");
      const requestIds = await Promise.all([success, failure].map((response) => response.headerValue("x-request-id")));
      expect(requestIds.every(Boolean)).toBe(true);
      expect(new Set(requestIds).size).toBe(2);
      const { enabledLayers, captures } = await diagnostics.collect(requestIds as string[]);
      expect(enabledLayers.length).toBeGreaterThan(0);
      expect(new Set(captures.map(({ layer }) => layer))).toEqual(new Set(enabledLayers));
      for (const capture of captures) verifyRedaction(capture.content, capture.layer);
    },
    async () => {
      await signOut(page);
      const params = new URLSearchParams(records[denied.queryCase].criteria);
      signedOutResponse = await request(page, "GET", `/api/tasks?${params}`);
    },
    async () => {
      expect(signedOutResponse.status()).toBe(denied.expectedResponse.status);
      const payload = await signedOutResponse.json();
      verifyRedaction(JSON.stringify(payload), "Signed-out service response");
      for (const field of denied.resultFieldsAbsent) expect(payload).not.toHaveProperty(field);
      expect(payload).toEqual(denied.expectedResponse.body);
    },
  ];
}, !searchRehearsal?.diagnostics ? "Requires real task-storage fault injection and collection from all enabled logging layers." : undefined));
