import { prisma } from "../../lib/prisma";
import { Role, TechnicianApplicationStatus } from "../../../generated/prisma/enums";
import { technicianApplicationService } from "../technician-application/technicianApplication.service";
import {
  TCreateService,
  TServiceFilters,
  TUpdateService,
} from "./service.interface";
import {
  ensureServiceDurationChangeIsSafe,
  lockTechnicianSchedule,
} from "../availability/schedule.utils";
import { writeAuditLog } from "../admin/auditLog.service";

const createNotFoundError = () =>
  Object.assign(new Error("Service not found"), { statusCode: 404 });

const getServiceAccessWhere = async (
  id: string,
  userId: string,
  role: Role,
) => {
  if (role === Role.ADMIN) {
    return { id, deletedAt: null };
  }

  if (role !== Role.TECHNICIAN) {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  await technicianApplicationService.assertTechnicianApproved(userId);

  const technicianProfile = await prisma.technicianProfile.findUnique({
    where: { userId },
    select: { id: true },
  });

  if (!technicianProfile) {
    throw createNotFoundError();
  }

  return { id, technicianId: technicianProfile.id, deletedAt: null };
};

const createServiceIntoDB = async (userId: string, payload: TCreateService) => {
  await technicianApplicationService.assertTechnicianApproved(userId);
  if (!Number.isInteger(payload.duration) || payload.duration <= 0 || payload.duration > 1440) {
    throw Object.assign(new Error("Service duration must be a positive whole number of minutes, up to 1440"), { statusCode: 400 });
  }

  const technicianProfile = await prisma.technicianProfile.findUnique({
    where: { userId },
  });

  if (!technicianProfile) {
    throw new Error("Technician profile not found for this user");
  }

  const service = await prisma.$transaction(async (tx) => {
    const created = await tx.service.create({
      data: { technicianId: technicianProfile.id, ...payload },
    });
    await writeAuditLog(tx, {
      actorId: userId,
      action: "CREATE",
      entity: "Service",
      targetId: created.id,
      metadata: { title: created.title, duration: created.duration, price: created.price },
    });
    return created;
  });

  return service;
};

const getAllServicesFromDB = async (filters: TServiceFilters) => {
  const { type, location, minRating, search } = filters;
  const page = filters.page ?? 1;
  const limit = Math.min(filters.limit ?? 20, 100);
  const where = {
    deletedAt: null,
    ...(search && { AND: [{ OR: [
        { title: { contains: search, mode: "insensitive" as const } },
        { description: { contains: search, mode: "insensitive" as const } },
        { category: { name: { contains: search, mode: "insensitive" as const } } },
      ] }] }),
    ...(type && { category: { name: { equals: type, mode: "insensitive" as const } } }),
    technician: {
      user: { is: { technicianApplication: { is: { status: TechnicianApplicationStatus.APPROVED } } } },
      ...(location && { location: { contains: location, mode: "insensitive" as const } }),
      ...(minRating !== undefined && { avgRating: { gte: minRating } }),
      },
  };
  const order = filters.sortOrder ?? "desc";
  const orderBy = filters.sortBy === "price"
    ? { price: order }
    : filters.sortBy === "rating"
      ? { technician: { avgRating: order } }
      : { createdAt: order };
  const [services, total] = await Promise.all([
    prisma.service.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy,
      include: { technician: true, category: true },
    }),
    prisma.service.count({ where }),
  ]);

  return { services, page, limit, total, totalPages: Math.ceil(total / limit) };
};

const getMyServicesFromDB = async (userId: string, page = 1, limit = 20) => {
  const technicianProfile = await prisma.technicianProfile.findUnique({
    where: { userId },
  });

  if (!technicianProfile) {
    throw new Error("Technician profile not found for this user");
  }

  const where = { technicianId: technicianProfile.id, deletedAt: null };
  const [services, total] = await Promise.all([prisma.service.findMany({
    where,
    skip: (page - 1) * limit,
    take: limit,
    include: {
      technician: true,
      category: true,
    },
    orderBy: {
      createdAt: "desc",
    },
  }), prisma.service.count({ where })]);

  return { services, page, limit, total, totalPages: Math.ceil(total / limit) };
};

const getSingleServiceFromDB = async (id: string) => {
  const service = await prisma.service.findUnique({
    where: { id, deletedAt: null, technician: { is: { user: { is: { technicianApplication: { is: { status: TechnicianApplicationStatus.APPROVED } } } } } } },
    include: { technician: true, category: true },
  });

  if (!service) {
    throw new Error("Service not found");
  }

  return service;
};

const updateServiceInDB = async (
  id: string,
  payload: TUpdateService,
  userId: string,
  role: Role,
) => {
  if (payload.duration !== undefined && (!Number.isInteger(payload.duration) || payload.duration <= 0 || payload.duration > 1440)) {
    throw Object.assign(new Error("Service duration must be a positive whole number of minutes, up to 1440"), { statusCode: 400 });
  }
  const where = await getServiceAccessWhere(id, userId, role);
  const updatedService = await prisma.$transaction(async (tx) => {
    if (payload.duration !== undefined) {
      const currentService = await tx.service.findFirst({ where, select: { id: true, technicianId: true } });
      if (!currentService) throw createNotFoundError();
      await lockTechnicianSchedule(tx, currentService.technicianId);
      await ensureServiceDurationChangeIsSafe(
        tx,
        currentService.technicianId,
        id,
        payload.duration,
      );
    }
    const result = await tx.service.updateMany({ where, data: payload });

    if (result.count === 0) {
      throw createNotFoundError();
    }

    const updated = await tx.service.findUniqueOrThrow({
      where: { id },
    });
    await writeAuditLog(tx, {
      actorId: userId,
      action: "UPDATE",
      entity: "Service",
      targetId: id,
      metadata: { changedFields: Object.keys(payload).join(",") },
    });
    return updated;
  });

  return updatedService;
};

const deleteServiceFromDB = async (
  id: string,
  userId: string,
  role: Role,
) => {
  const where = await getServiceAccessWhere(id, userId, role);
  const deletedService = await prisma.$transaction(async (tx) => {
    const service = await tx.service.findFirst({ where });

    if (!service) {
      throw createNotFoundError();
    }

    const result = await tx.service.updateMany({ where, data: { deletedAt: new Date() } });

    if (result.count === 0) {
      throw createNotFoundError();
    }

    await writeAuditLog(tx, {
      actorId: userId,
      action: "SOFT_DELETE",
      entity: "Service",
      targetId: id,
      metadata: { title: service.title },
    });
    return { ...service, deletedAt: new Date() };
  });

  return deletedService;
};

export const serviceService = {
  createServiceIntoDB,
  getAllServicesFromDB,
  getMyServicesFromDB,
  getSingleServiceFromDB,
  updateServiceInDB,
  deleteServiceFromDB,
};
