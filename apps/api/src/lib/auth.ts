import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { env } from "../config/env";

const BCRYPT_COST = 12;

export async function hashPassword(plaintext: string): Promise<string> {
  return bcrypt.hash(plaintext, BCRYPT_COST);
}

export async function comparePassword(
  plaintext: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(plaintext, hash);
}

interface JWTPayload {
  userId: string;
  workspaceId: string;
  role: string;
}

export function signToken(payload: JWTPayload): string {
  const configuration = env();
  return jwt.sign(
    payload,
    configuration.JWT_SECRET,
    {
      expiresIn: configuration.JWT_EXPIRES_IN,
      subject: payload.userId,
      issuer: "siteseo-automator",
    } as jwt.SignOptions,
  );
}

export function verifyToken(
  token: string,
): JWTPayload & { iat: number; exp: number } {
  const configuration = env();
  return jwt.verify(token, configuration.JWT_SECRET, {
    issuer: "siteseo-automator",
  }) as JWTPayload & { iat: number; exp: number };
}

export { BCRYPT_COST };
