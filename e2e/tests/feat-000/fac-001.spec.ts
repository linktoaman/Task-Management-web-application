import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";

const seed = JSON.parse(readFileSync(
  resolve(__dirname, "../../fixtures/feat-000-foundation.seed.json"), "utf8",
));
const [entry, health] = seed.scenarios["FAC-001"].map((key: string) => seed.httpCases[key]);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

async function requestWithinOrigin(context: APIRequestContext, origin: string, request: { method: string; path: string }) {
  let url = new URL(request.path, origin);
  const visited = new Set<string>();

  while (url.origin === origin && !visited.has(url.href)) {
    visited.add(url.href);
    const response = await context.fetch(url.href, { method: request.method, maxRedirects: 0 });
    const location = response.headers().location;
    if (!redirectStatuses.has(response.status()) || !location) {
      return { response, destination: url.href };
    }
    url = new URL(location, url);
  }

  return { response: null, destination: url.href };
}

test.skip(({ baseURL }) => !baseURL, "Set TASK_E2E_PUBLIC_HTTPS_ORIGIN to the approved deployment origin; localhost is not deployment evidence.");

test("The entry and public liveness response share one secure origin", { tag: ["@FEAT-000", "@FAC-001"] }, async ({ baseURL, page, playwright }) => {
  let origin: string;
  let responses: { destination: string; status?: number; mediaType?: string; body?: string }[];

  await test.step("Given the built application is deployed at the configured public HTTPS origin", async () => {
    const publicUrl = new URL(baseURL!);
    expect(publicUrl.protocol).toBe(`${entry.conditions.scheme}:`);
    expect(publicUrl.href).toBe(`${publicUrl.origin}/`);
    origin = publicUrl.origin;
  });

  await test.step("When a visitor without credentials requests GET / and GET /health at that origin", async () => {
    responses = await Promise.all([entry, health].map(async (record) => {
      const context = await playwright.request.newContext({ storageState: { cookies: [], origins: [] } });
      try {
        const result = await requestWithinOrigin(context, origin, record.request);
        const response = result.response;
        return {
          destination: result.destination,
          status: response?.status(),
          mediaType: response?.headers()["content-type"]?.split(";")[0].trim(),
          body: await response?.text(),
        };
      } finally {
        await context.dispose();
      }
    }));
  });

  await test.step("Then both requests succeed without leaving that HTTPS origin", async () => {
    for (const [index, record] of [entry, health].entries()) {
      const result = responses[index];
      expect(new URL(result.destination).origin, record.request.path).toBe(origin);
      expect(result.status, `${record.request.path} must reach a successful response without a redirect loop`).toBe(record.expected.status);
    }
  });

  await test.step("And the entry returns the application document", async () => {
    expect(responses[0].mediaType).toBe(entry.expected.mediaType);
    const document = await page.evaluate((body) => {
      const parsed = new DOMParser().parseFromString(body!, "text/html");
      return { title: parsed.title, appShell: !!parsed.getElementById("root"), appModule: !!parsed.querySelector('script[type="module"][src]') };
    }, responses[0].body);
    expect(document).toEqual({ title: "Task Management", appShell: true, appModule: true });
  });

  await test.step("And the health response is JSON that reports only that the service is up", async () => {
    expect(responses[1].mediaType).toBe(health.expected.mediaType);
    expect(JSON.parse(responses[1].body!)).toMatchObject(health.expected.exactBody);
  });

  await test.step("And it contains no identity, task, credential, or internal diagnostic details", async () => {
    expect(JSON.parse(responses[1].body!)).toStrictEqual(health.expected.exactBody);
  });
});
