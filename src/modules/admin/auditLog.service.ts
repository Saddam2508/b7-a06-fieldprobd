import { Prisma } from "../../../generated/prisma/client";
import { prisma } from "../../lib/prisma";

type AuditEntry = {
  actorId?: string;
  action: string;
  entity: string;
  targetId: string;
  metadata?: Record<string, string | number | boolean | null>;
};

export const writeAuditLog = async (
  tx: Prisma.TransactionClient,
  entry: AuditEntry,
) => tx.auditLog.create({
  data: {
    ...(entry.actorId && { actorId: entry.actorId }),
    action: entry.action,
    entity: entry.entity,
    targetId: entry.targetId,
    ...(entry.metadata && { metadata: entry.metadata }),
  },
});

export const getAuditLogs = async (page = 1, take = 20) => {
  const limit = Math.min(Math.max(take, 1), 100);
  const [logs, total] = await Promise.all([prisma.auditLog.findMany({
    skip: (page - 1) * limit,
    take: limit,
    orderBy: { createdAt: "desc" },
    include: {
      actor: { select: { id: true, name: true, email: true, role: true } },
    },
  }), prisma.auditLog.count()]);
  return { logs, page, limit, total, totalPages: Math.ceil(total / limit) };
};

