import fs from "node:fs";
import path from "node:path";
import { benchmarkReportSchema } from "@intentflow/shared";

const jsonPath = path.resolve(process.cwd(), "..", "docs", "benchmarks", "benchmark-results.json");
if (!fs.existsSync(jsonPath)) {
  console.error(`Benchmark file missing: ${jsonPath}`);
  process.exit(1);
}

const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as unknown;
const parsed = benchmarkReportSchema.parse(raw);

if (parsed.environment.trialsPerMethod < 3) {
  throw new Error(`Expected >= 3 trials per method, got ${parsed.environment.trialsPerMethod}`);
}
if (parsed.scenarios.length < 4) {
  throw new Error(`Expected >= 4 benchmark scenarios, got ${parsed.scenarios.length}`);
}
const unverified = parsed.trials.filter((t) => !t.passed || !t.verified);
if (unverified.length > 0) {
  throw new Error(`Found ${unverified.length} failed/unverified benchmark trials`);
}

console.log(
  JSON.stringify(
    {
      verified: true,
      generatedAt: parsed.generatedAt,
      scenarios: parsed.scenarios.length,
      totalTrials: parsed.trials.length,
      trialsPerMethod: parsed.environment.trialsPerMethod,
    },
    null,
    2,
  ),
);
