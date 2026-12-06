import fs from "node:fs";
import path from "node:path";
import { validateBenchmarkReportSemantic } from "../src/modules/benchmarks/benchmark-validator.js";

const dir = path.resolve(process.cwd(), "..", "docs", "benchmarks");
const jsonPath = path.join(dir, "benchmark-results.json");
const csvPath = path.join(dir, "benchmark-results.csv");

if (!fs.existsSync(jsonPath) || !fs.existsSync(csvPath)) {
  console.error(`Missing benchmark artifacts: ${jsonPath} / ${csvPath}`);
  process.exit(1);
}

const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as unknown;
const csvText = fs.readFileSync(csvPath, "utf8");
const result = validateBenchmarkReportSemantic(raw, csvText);

if (!result.valid) {
  console.error("BENCHMARK_SEMANTIC_VERIFICATION_FAILED:", result.errors);
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      verified: true,
      generatedAt: result.report.generatedAt,
      applicationVersion: result.report.applicationVersion,
      fixtureIdentity: result.report.fixtureIdentity,
      scenarios: result.report.scenarios.length,
      totalTrials: result.report.trials.length,
      trialsPerMethod: result.report.environment.trialsPerMethod,
    },
    null,
    2,
  ),
);
