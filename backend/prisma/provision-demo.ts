import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "../src/config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import { PasswordService } from "../src/security/password.service.js";
import { assertSafeSeedEnvironment } from "./seed/config.js";
import { SYNTHETIC_USERS } from "./seed/rbac.seed.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CREDENTIALS_FILE_PATH = path.resolve(__dirname, "../.demo-credentials.local.json");

interface LocalCredentialEntry {
  name: string;
  email: string;
  role: string;
  password: string;
}

interface LocalCredentialsFile {
  notice: string;
  generatedAt: string;
  accounts: LocalCredentialEntry[];
}

function generateStrongDemoPassword(): string {
  // 24 chars base64url (~144 bits entropy) plus guaranteed uppercase, lowercase, digit, symbol; total 28 bytes (< 72 bcrypt limit)
  const core = crypto.randomBytes(18).toString("base64url");
  const suffixDigit = String(crypto.randomInt(10, 99));
  return `If!${core}aA${suffixDigit}`;
}

function readExistingCredentialsFile(): LocalCredentialsFile | null {
  if (!fs.existsSync(CREDENTIALS_FILE_PATH)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(CREDENTIALS_FILE_PATH, "utf8");
    return JSON.parse(raw) as LocalCredentialsFile;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  assertSafeSeedEnvironment();
  const rotate = process.argv.includes("--rotate");
  const env = parseEnv(process.env);
  const rawRounds = Number(process.env.BCRYPT_ROUNDS ?? "12");
  const rounds = Number.isInteger(rawRounds) && rawRounds >= 10 && rawRounds <= 14 ? rawRounds : 12;

  initDatabasePool(env.DATABASE_URL);
  const prisma = getPrismaClient();
  const passwordService = new PasswordService(rounds);

  const existingCredentials = readExistingCredentialsFile();
  const existingMap = new Map(
    (existingCredentials?.accounts ?? []).map((entry) => [entry.email.toLowerCase(), entry]),
  );

  const nextAccounts: LocalCredentialEntry[] = [];
  const summary: Array<{
    email: string;
    role: string;
    status: "provisioned" | "rotated" | "preserved";
  }> = [];
  let wroteCredentials = false;

  for (const demoUser of SYNTHETIC_USERS) {
    const email = PasswordService.normalizeEmail(demoUser.email);
    const dbUser = await prisma.user.findUnique({
      where: { email },
      include: { role: true },
    });

    if (!dbUser) {
      throw new Error(
        `Required demo user '${email}' was not found in database. Run 'npm run db:seed' first.`,
      );
    }

    if (dbUser.passwordHash && !rotate) {
      const prior = existingMap.get(email);
      if (prior) {
        nextAccounts.push(prior);
      }
      summary.push({
        email,
        role: dbUser.role.name,
        status: "preserved",
      });
      continue;
    }

    const generatedPassword = generateStrongDemoPassword();
    const passwordHash = await passwordService.hash(generatedPassword);

    await prisma.user.update({
      where: { id: dbUser.id },
      data: {
        passwordHash,
        isActive: true,
      },
    });

    // Revoke any active sessions when rotating or freshly provisioning credentials
    await prisma.authSession.updateMany({
      where: { userId: dbUser.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    nextAccounts.push({
      name: dbUser.name,
      email,
      role: dbUser.role.name,
      password: generatedPassword,
    });
    summary.push({
      email,
      role: dbUser.role.name,
      status: dbUser.passwordHash ? "rotated" : "provisioned",
    });
    wroteCredentials = true;
  }

  if (wroteCredentials && nextAccounts.length > 0) {
    const payload: LocalCredentialsFile = {
      notice: "LOCAL DEVELOPMENT ONLY — DO NOT COMMIT, LOG, OR SHARE",
      generatedAt: new Date().toISOString(),
      accounts: nextAccounts,
    };
    fs.writeFileSync(CREDENTIALS_FILE_PATH, `${JSON.stringify(payload, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  console.log(
    JSON.stringify(
      {
        rotated: rotate,
        credentialsFile: "backend/.demo-credentials.local.json",
        fileUpdated: wroteCredentials,
        accounts: summary,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("Demo credential provisioning failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
