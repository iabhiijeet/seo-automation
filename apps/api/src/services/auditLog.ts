import { Prisma } from "@prisma/client";
import { prisma } from "../lib/db";

export async function writeAuditLog(
  workspaceId: string | null,
  userId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> | null,
  ip: string | undefined
) {
  await prisma.auditLog.create({
    data: {
      workspaceId,
      userId,
      action,
      entityType,
      entityId,
      details: details ? (details as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  });
}
