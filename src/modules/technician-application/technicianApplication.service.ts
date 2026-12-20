import { TechnicianApplicationStatus } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";

const notFound = () => Object.assign(new Error("Technician application not found"), { statusCode: 404 });
const forbidden = () => Object.assign(new Error("Technician credential approval is required"), { statusCode: 403 });

export async function assertTechnicianApproved(userId: string) {
  const application = await prisma.technicianApplication.findUnique({
    where: { userId },
    select: { status: true },
  });
  if (application?.status !== TechnicianApplicationStatus.APPROVED) throw forbidden();
}

const documentSummary = { id: true, fileName: true, mediaType: true, byteSize: true, createdAt: true } as const;

const getMyApplication = async (userId: string) => {
  const application = await prisma.technicianApplication.findUnique({
    where: { userId },
    include: { documents: { select: documentSummary } },
  });
  return application;
};

const submitApplication = async (userId: string, payload: {
  credentialType: string;
  credentialNumber?: string;
  issuingAuthority?: string;
  notes?: string;
  documentIds: string[];
}) => {
  if (new Set(payload.documentIds).size !== payload.documentIds.length) {
    throw Object.assign(new Error("Duplicate credential documents are not allowed"), { statusCode: 400 });
  }
  return prisma.$transaction(async (tx) => {
    const documents = await tx.technicianApplicationDocument.findMany({
      where: { id: { in: payload.documentIds }, ownerId: userId, applicationId: null },
      select: { id: true },
    });
    if (documents.length !== payload.documentIds.length) {
      throw Object.assign(new Error("One or more uploaded documents are missing or not owned by this account"), { statusCode: 403 });
    }

    const previous = await tx.technicianApplication.findUnique({ where: { userId }, select: { id: true } });
    const application = previous
      ? await tx.technicianApplication.update({
          where: { userId },
          data: {
            credentialType: payload.credentialType,
            credentialNumber: payload.credentialNumber ?? null,
            issuingAuthority: payload.issuingAuthority ?? null,
            notes: payload.notes ?? null,
            status: TechnicianApplicationStatus.PENDING,
            rejectionReason: null,
            reviewerId: null,
            reviewedAt: null,
            submittedAt: new Date(),
            documents: { deleteMany: {} },
          },
        })
      : await tx.technicianApplication.create({
          data: {
            userId,
            credentialType: payload.credentialType,
            credentialNumber: payload.credentialNumber ?? null,
            issuingAuthority: payload.issuingAuthority ?? null,
            notes: payload.notes ?? null,
          },
        });

    const attached = await tx.technicianApplicationDocument.updateMany({
      where: { id: { in: payload.documentIds }, ownerId: userId, applicationId: null },
      data: { applicationId: application.id },
    });
    if (attached.count !== payload.documentIds.length) {
      throw Object.assign(new Error("Credential documents changed while submitting"), { statusCode: 409 });
    }
    return tx.technicianApplication.findUniqueOrThrow({
      where: { id: application.id },
      include: { documents: { select: documentSummary } },
    });
  });
};

const storeDocument = async (userId: string, fileName: string, mediaType: string, content: Buffer) => {
  const safeName = fileName.replace(/[\\/]/g, "_").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-180) || "credential";
  const bytes = new Uint8Array(content.byteLength);
  bytes.set(content);
  return prisma.technicianApplicationDocument.create({
    data: { ownerId: userId, fileName: safeName, mediaType, byteSize: content.byteLength, content: bytes },
    select: documentSummary,
  });
};

const listApplications = async (page: number, limit: number, status?: TechnicianApplicationStatus) => {
  const where = status ? { status } : {};
  const [applications, total] = await Promise.all([
    prisma.technicianApplication.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { submittedAt: "desc" },
      include: {
        user: { select: { id: true, name: true, email: true } },
        reviewer: { select: { id: true, name: true } },
        documents: { select: documentSummary },
      },
    }),
    prisma.technicianApplication.count({ where }),
  ]);
  return { applications, page, limit, total, totalPages: Math.ceil(total / limit) };
};

const getApplication = async (id: string) => {
  const application = await prisma.technicianApplication.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, name: true, email: true } },
      reviewer: { select: { id: true, name: true } },
      documents: { select: documentSummary },
    },
  });
  if (!application) throw notFound();
  return application;
};

const reviewApplication = async (id: string, reviewerId: string, decision: {
  status: Extract<TechnicianApplicationStatus, "APPROVED" | "REJECTED">;
  rejectionReason?: string;
}) => prisma.$transaction(async (tx) => {
  const current = await tx.technicianApplication.findUnique({ where: { id } });
  if (!current) throw notFound();
  if (current.status !== TechnicianApplicationStatus.PENDING) {
    throw Object.assign(new Error("Only pending applications can be reviewed"), { statusCode: 409 });
  }
  const result = await tx.technicianApplication.updateMany({
    where: { id, status: TechnicianApplicationStatus.PENDING },
    data: {
      status: decision.status,
      rejectionReason: decision.status === TechnicianApplicationStatus.REJECTED ? decision.rejectionReason ?? null : null,
      reviewerId,
      reviewedAt: new Date(),
    },
  });
  if (!result.count) throw Object.assign(new Error("Application was already reviewed"), { statusCode: 409 });
  return tx.technicianApplication.findUniqueOrThrow({
    where: { id },
    include: {
      user: { select: { id: true, name: true, email: true } },
      reviewer: { select: { id: true, name: true } },
      documents: { select: documentSummary },
    },
  });
});

const getAuthorizedDocument = async (applicationId: string, documentId: string) => {
  const document = await prisma.technicianApplicationDocument.findFirst({
    where: { id: documentId, applicationId },
    select: { fileName: true, mediaType: true, content: true },
  });
  if (!document) throw notFound();
  return document;
};

export const technicianApplicationService = {
  assertTechnicianApproved,
  getMyApplication,
  submitApplication,
  storeDocument,
  listApplications,
  getApplication,
  reviewApplication,
  getAuthorizedDocument,
};
