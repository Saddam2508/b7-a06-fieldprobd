import assert from "node:assert/strict";
import test, { after } from "node:test";
import { TechnicianApplicationStatus } from "../generated/prisma/enums";
import { prisma } from "../src/lib/prisma";
import { assertTechnicianApproved, technicianApplicationService } from "../src/modules/technician-application/technicianApplication.service";
import { overrideMethod } from "./test-mocks";

after(async () => { await prisma.$disconnect(); });

test("technician access requires an approved credential application", async (t) => {
  let status: string | null = null;
  overrideMethod(t, prisma.technicianApplication, "findUnique", async () => status ? { status } : null);

  await assert.rejects(assertTechnicianApproved("tech-1"), { statusCode: 403 });
  status = TechnicianApplicationStatus.PENDING;
  await assert.rejects(assertTechnicianApproved("tech-1"), { statusCode: 403 });
  status = TechnicianApplicationStatus.APPROVED;
  await assert.doesNotReject(assertTechnicianApproved("tech-1"));
});

test("credential submission attaches only owned, unattached documents and creates a pending application", async (t) => {
  let createData: any;
  let attachedIds: string[] = [];
  overrideMethod(t, prisma as any, "$transaction", async (callback: (tx: any) => unknown) => callback({
    technicianApplicationDocument: {
      findMany: async ({ where }: any) => where.ownerId === "tech-1" ? [{ id: "doc-1" }] : [],
      updateMany: async ({ where }: any) => { attachedIds = where.id.in; return { count: attachedIds.length }; },
    },
    technicianApplication: {
      findUnique: async () => null,
      create: async ({ data }: any) => { createData = data; return { id: "app-1" }; },
      findUniqueOrThrow: async () => ({ id: "app-1", status: TechnicianApplicationStatus.PENDING }),
    },
  }));

  const result = await technicianApplicationService.submitApplication("tech-1", {
    credentialType: "Trade license", documentIds: ["doc-1"],
  });
  assert.equal(createData.userId, "tech-1");
  assert.equal(createData.credentialType, "Trade license");
  assert.deepEqual(attachedIds, ["doc-1"]);
  assert.equal(result.status, TechnicianApplicationStatus.PENDING);
});

test("review decisions persist reviewer and timestamp, with rejection reason only on rejection", async (t) => {
  let write: any;
  overrideMethod(t, prisma as any, "$transaction", async (callback: (tx: any) => unknown) => callback({
    technicianApplication: {
      findUnique: async () => ({ id: "app-1", status: TechnicianApplicationStatus.PENDING }),
      updateMany: async ({ data }: any) => { write = data; return { count: 1 }; },
      findUniqueOrThrow: async () => ({ id: "app-1", status: write.status }),
    },
  }));

  await technicianApplicationService.reviewApplication("app-1", "admin-1", {
    status: TechnicianApplicationStatus.REJECTED, rejectionReason: "Document is unreadable",
  });
  assert.equal(write.status, TechnicianApplicationStatus.REJECTED);
  assert.equal(write.rejectionReason, "Document is unreadable");
  assert.equal(write.reviewerId, "admin-1");
  assert.ok(write.reviewedAt instanceof Date);

  await technicianApplicationService.reviewApplication("app-1", "admin-2", {
    status: TechnicianApplicationStatus.APPROVED,
  });
  assert.equal(write.status, TechnicianApplicationStatus.APPROVED);
  assert.equal(write.rejectionReason, null);
  assert.equal(write.reviewerId, "admin-2");
});
