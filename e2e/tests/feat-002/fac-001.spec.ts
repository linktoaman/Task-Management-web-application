import { apply, assertCase, assertCriteria, button, cases, clearAll, expect, matches, openWorkspace, prepare, scenario, setup, task, test } from "../../support/search-filter";

const fac = "FAC-001";
const records = cases(fac);
const unfiltered = records["unfiltered-list"];
const substring = records["title-substring"];
const combined = records["combined-report"];
const withoutQuery = records["without-query"];
const withoutStatus = records["without-status"];
const withoutPriority = records["without-priority"];

test(...scenario(fac, "Search starts unrestricted and matches titles regardless of case", (page) => {
  const searchFor = async (query: string) => {
    const response = page.waitForResponse((response) => matches({ query })(new URL(response.url())));
    await apply(page, { query });
    expect((await response).ok()).toBe(true);
  };
  return [
    () => prepare(page, unfiltered.account),
    async () => {
      const descriptionOnly = unfiltered.expectedTasks.filter((key: string) => !substring.expectedTasks.includes(key));
      expect(descriptionOnly).toHaveLength(1);
      expect(task(descriptionOnly[0]).description).toContain(substring.queryVariants[0]);
    },
    () => openWorkspace(page),
    async () => { await assertCriteria(page, unfiltered.criteria); await assertCase(page, unfiltered); },
    () => searchFor(substring.queryVariants[0]),
    () => assertCase(page, substring),
    () => searchFor(substring.queryVariants[1]),
    () => assertCase(page, substring),
  ];
}));

test(...scenario(fac, "Removing one restriction leaves the other two in place", (page) => [
  async () => { await setup(page, combined.account); await apply(page, combined.criteria); },
  () => assertCase(page, combined),
  () => button(page, `Clear Title: ${combined.criteria.query}`).click(),
  async () => { await assertCriteria(page, withoutQuery.criteria); await assertCase(page, withoutQuery); },
  async () => {
    await apply(page, { query: combined.criteria.query });
    await button(page, `Clear Status: ${combined.criteria.status}`).click();
  },
  async () => { await assertCriteria(page, withoutStatus.criteria); await assertCase(page, withoutStatus); },
  async () => {
    await apply(page, { status: combined.criteria.status });
    await button(page, `Clear Priority: ${combined.criteria.priority}`).click();
  },
  async () => { await assertCriteria(page, withoutPriority.criteria); await assertCase(page, withoutPriority); },
  async () => { await apply(page, { priority: combined.criteria.priority }); await clearAll(page).click(); },
  async () => { await assertCriteria(page, unfiltered.criteria); await assertCase(page, unfiltered); },
]));
