import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cases, expect, scenario, test } from "../../support/search-filter";

const fac = "FAC-006";
const records = cases(fac);
const workload = records["staging-list-workload"];
const staffTiming = records["staff-find-task-timing"];
const workloadPath = resolve(__dirname, "../../.tmp/search-workload-evidence.json");
const staffPath = resolve(__dirname, "../../.tmp/search-staff-evidence.json");

function positive(value: number) {
  expect(Number.isFinite(value) && value > 0).toBe(true);
}

test(...scenario(fac, "Staging list workload is assessed against approved operational targets", () => {
  const report = JSON.parse(readFileSync(workloadPath, "utf8"));
  const shapes = Object.keys(workload.workloadShapes);
  const scopes = [...shapes, "overall"];
  return [
    async () => {
      expect(report.approval).toMatchObject({ configurationRef: workload.configurationRef });
      for (const key of ["reference", "candidateDigest", "taskDistribution", "observationPoint", "warmUpAndSampleWindow", "errorAndTimeoutRules"]) expect(report.approval[key]).toBeTruthy();
      positive(report.approval.perUserTaskVolume);
      positive(report.approval.concurrency);
      positive(report.approval.latencyPercentile);
      expect(report.approval.latencyPercentile).toBeLessThanOrEqual(100);
      positive(report.approval.latencyThresholdMs);
      expect(Object.keys(report.approval.requestMix).sort()).toEqual([...shapes].sort());
      for (const shape of shapes) positive(report.approval.requestMix[shape]);
      expect(Date.parse(report.approval.approvedAt)).toBeLessThan(Date.parse(report.run.startedAt));
    },
    async () => {
      expect(report.run.environment).toBe("staging");
      expect(report.run.candidateDigest).toBe(report.approval.candidateDigest);
      expect(report.run.queryCases).toEqual(workload.workloadShapes);
      for (const shape of shapes) positive(report.results[shape].attempts);
    },
    async () => {
      expect(report.run.startedAt).toMatch(/Z$/);
      expect(report.run.endedAt).toMatch(/Z$/);
      expect(Date.parse(report.run.endedAt)).toBeGreaterThan(Date.parse(report.run.startedAt));
      for (const key of ["observationPoint", "perUserTaskVolume", "taskDistribution", "concurrency", "requestMix"]) expect(report.run[key]).toEqual(report.approval[key]);
      for (const scope of scopes) {
        const result = report.results[scope];
        expect(result.ownedResultsAndCountsVerified).toBe(true);
        for (const key of ["attempts", "errors", "timeouts", "latencySamples"]) {
          expect(Number.isInteger(result[key])).toBe(true);
          expect(result[key]).toBeGreaterThanOrEqual(0);
          expect(result[key]).toBeLessThanOrEqual(result.attempts);
        }
        positive(result.latencySamples);
      }
      for (const key of ["attempts", "errors", "timeouts", "latencySamples"]) {
        expect(report.results.overall[key]).toBe(shapes.reduce((sum, shape) => sum + report.results[shape][key], 0));
      }
    },
    async () => {
      for (const scope of scopes) {
        const result = report.results[scope];
        expect(result.percentile).toBe(report.approval.latencyPercentile);
        positive(result.observedLatencyMs);
        expect(result.observedLatencyMs, `Approved latency target: ${scope}`).toBeLessThanOrEqual(report.approval.latencyThresholdMs);
      }
    },
  ];
}, !existsSync(workloadPath) ? `Requires approved ${workload.configurationRef} settings and measured staging workload evidence.` : undefined, false));

test(...scenario(fac, "Staff task-finding time is compared with a pre-switch baseline", () => {
  const report = JSON.parse(readFileSync(staffPath, "utf8"));
  return [
    async () => {
      expect(report.approval.configurationRef).toBe(staffTiming.configurationRef);
      for (const key of ["reference", "staffSample", "approvedPromptPairs", "timingProtocol", "correctnessRules", "aggregation"]) expect(report.approval[key]).toBeTruthy();
      expect(report.approval.approvedPromptPairs.length).toBeGreaterThan(0);
      expect(Date.parse(report.approval.approvedAt)).toBeLessThan(Date.parse(report.app.startedAt));
      positive(report.approval.minimumImprovement);
      expect(["milliseconds", "fraction", "percent"]).toContain(report.approval.improvementUnit);
    },
    async () => {
      expect(report.baseline.workflow).toBe("current-tools");
      expect(Date.parse(report.baseline.endedAt)).toBeLessThan(Date.parse(report.switchedAt));
      expect(Date.parse(report.baseline.endedAt)).toBeLessThan(Date.parse(report.app.startedAt));
      positive(report.baseline.aggregateDurationMs);
    },
    async () => {
      expect(report.app.workflow).toBe("taskbook");
      for (const phase of [report.baseline, report.app]) {
        for (const key of ["timingProtocol", "correctnessRules", "aggregation", "staffSample", "approvedPromptPairs"]) expect(phase[key]).toEqual(report.approval[key]);
        positive(phase.aggregateDurationMs);
      }
    },
    async () => {
      expect(report.comparison.documentReference).toBeTruthy();
      expect(report.comparison.correctnessVerified).toBe(true);
      const difference = report.baseline.aggregateDurationMs - report.app.aggregateDurationMs;
      const fraction = difference / report.baseline.aggregateDurationMs;
      const observedImprovement = { milliseconds: difference, fraction, percent: 100 * fraction }[report.approval.improvementUnit as "milliseconds" | "fraction" | "percent"];
      expect(report.comparison.improvementUnit).toBe(report.approval.improvementUnit);
      expect(report.comparison.observedImprovement).toBeCloseTo(observedImprovement);
      expect(observedImprovement).toBeGreaterThanOrEqual(report.approval.minimumImprovement);
    },
  ];
}, !existsSync(staffPath) ? `Requires approved ${staffTiming.configurationRef} staff-study protocol, pre-switch baseline, and documented app comparison.` : undefined, false));
