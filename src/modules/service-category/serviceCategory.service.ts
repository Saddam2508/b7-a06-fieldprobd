import { prisma } from "../../lib/prisma";
import {
  TCreateServiceCategory,
  TUpdateServiceCategory,
} from "./serviceCategory.interface";
import { writeAuditLog } from "../admin/auditLog.service";

const createServiceCategoryIntoDB = async (payload: TCreateServiceCategory, actorId: string) =>
  prisma.$transaction(async (tx) => {
    const serviceCategory = await tx.serviceCategory.create({ data: payload });
    await writeAuditLog(tx, { actorId, action: "CREATE", entity: "ServiceCategory", targetId: serviceCategory.id, metadata: { name: serviceCategory.name } });
    return serviceCategory;
  });

const getAllServiceCategoriesFromDB = async (page = 1, limit = 20) => {
  const [serviceCategories, total] = await Promise.all([prisma.serviceCategory.findMany({
    skip: (page - 1) * limit,
    take: limit,
    orderBy: { name: "asc" },
    include: { services: { where: { deletedAt: null } } },
  }), prisma.serviceCategory.count()]);
  return { serviceCategories, page, limit, total, totalPages: Math.ceil(total / limit) };
};

const getSingleServiceCategoryFromDB = async (id: string) => {
  const serviceCategory = await prisma.serviceCategory.findUnique({
    where: { id },
    include: { services: { where: { deletedAt: null } } },
  });

  if (!serviceCategory) {
    throw new Error("Service category not found");
  }

  return serviceCategory;
};

const updateServiceCategoryInDB = async (
  id: string,
  payload: TUpdateServiceCategory,
  actorId: string,
) => {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.serviceCategory.update({ where: { id }, data: payload });
    await writeAuditLog(tx, { actorId, action: "UPDATE", entity: "ServiceCategory", targetId: id, metadata: { changedFields: Object.keys(payload).join(",") } });
    return updated;
  });
};

const deleteServiceCategoryFromDB = async (id: string, actorId: string) => {
  return prisma.$transaction(async (tx) => {
    const deleted = await tx.serviceCategory.delete({ where: { id } });
    await writeAuditLog(tx, { actorId, action: "DELETE", entity: "ServiceCategory", targetId: id, metadata: { name: deleted.name } });
    return deleted;
  });
};

export const serviceCategoryService = {
  createServiceCategoryIntoDB,
  getAllServiceCategoriesFromDB,
  getSingleServiceCategoryFromDB,
  updateServiceCategoryInDB,
  deleteServiceCategoryFromDB,
};
