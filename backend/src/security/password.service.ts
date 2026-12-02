import bcrypt from "bcrypt";
import { AppError } from "../errors/app-error.js";

const MAX_BCRYPT_BYTES = 72;

export class PasswordService {
  private readonly rounds: number;
  private dummyHashPromise: Promise<string> | null = null;

  constructor(rounds = 12) {
    if (!Number.isInteger(rounds) || rounds < 10 || rounds > 14) {
      throw new Error(`Invalid bcrypt work factor: ${rounds}. Must be between 10 and 14.`);
    }
    this.rounds = rounds;
  }

  static normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  static assertSupportedPasswordBytes(password: string): void {
    const byteLength = Buffer.byteLength(password, "utf8");
    if (byteLength === 0) {
      throw new AppError(400, "VALIDATION_ERROR", "Password is required.");
    }
    if (byteLength > MAX_BCRYPT_BYTES) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Password must not exceed ${MAX_BCRYPT_BYTES} UTF-8 bytes.`,
      );
    }
  }

  async hash(password: string): Promise<string> {
    PasswordService.assertSupportedPasswordBytes(password);
    return bcrypt.hash(password, this.rounds);
  }

  private getDummyHash(): Promise<string> {
    if (!this.dummyHashPromise) {
      this.dummyHashPromise = bcrypt.hash("intentflow-dummy-timing-guard-value", this.rounds);
    }
    return this.dummyHashPromise;
  }

  async verify(password: string, storedHash: string | null): Promise<boolean> {
    const byteLength = Buffer.byteLength(password, "utf8");
    if (byteLength === 0 || byteLength > MAX_BCRYPT_BYTES) {
      return false;
    }

    if (!storedHash) {
      // Perform dummy bcrypt work to reduce timing discrepancies on missing/unprovisioned accounts
      const dummy = await this.getDummyHash();
      await bcrypt.compare(password, dummy);
      return false;
    }

    return bcrypt.compare(password, storedHash);
  }
}
