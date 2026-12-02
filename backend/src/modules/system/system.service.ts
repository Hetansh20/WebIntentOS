import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HealthData, ReadinessData } from "@intentflow/shared";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, "../../../package.json");
    const raw = fs.readFileSync(pkgPath, "utf-8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version.length > 0
      ? parsed.version
      : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

const SERVICE_VERSION = readPackageVersion();

export type DatabaseReadinessProbe = () => Promise<boolean>;

export class SystemService {
  private readonly probeDatabase: DatabaseReadinessProbe;

  constructor(probeDatabase: DatabaseReadinessProbe) {
    this.probeDatabase = probeDatabase;
  }

  getHealth(): HealthData {
    return {
      service: "intentflow-api",
      status: "ok",
      version: SERVICE_VERSION,
      timestamp: new Date().toISOString(),
    };
  }

  async getReadiness(): Promise<{ ready: boolean; data: ReadinessData }> {
    const connected = await this.probeDatabase();
    if (connected) {
      return {
        ready: true,
        data: {
          status: "ready",
          checks: {
            database: "connected",
          },
        },
      };
    }

    return {
      ready: false,
      data: {
        status: "not_ready",
        checks: {
          database: "unavailable",
        },
      },
    };
  }
}
