import { prisma } from "../../lib/prisma";
import { TCreateAvailability, TUpdateAvailability } from "./availability.interface";
import { Role } from "../../../generated/prisma/enums";
import {
  ensureExistingBookingsFitSlots,
  lockTechnicianSchedule,
  validateAvailabilitySlots,
} from "./schedule.utils";
import { writeAuditLog } from "../admin/auditLog.service";
import { TechnicianApplicationStatus } from "../../../generated/prisma/enums";

const createNotFoundError = () =>
  Object.assign(new Error("Availability slot not found"), {
    statusCode: 404,
  });

const createTechnicianProfileNotFoundError = () =>
  Object.assign(new Error("Technician profile not found"), {
    statusCode: 404,
  });

const getAvailabilityAccessWhere = async (
  id: string,
  userId: string,
  role: Role,
) => {
  if (role === Role.ADMIN) {
    return { id };
  }

  if (role !== Role.TECHNICIAN) {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  const technicianProfile = await prisma.technicianProfile.findUnique({
    where: { userId },
    select: { id: true },
  });

  if (!technicianProfile) {
    throw createNotFoundError();
  }

  return { id, technicianId: technicianProfile.id };
};

const createAvailabilityIntoDB = async (
  technicianId: string,
  payload: TCreateAvailability,
  userId: string,
  role: Role,
) => {
  validateAvailabilitySlots([payload]);
  if (role !== Role.TECHNICIAN) {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  const technicianProfile = await prisma.technicianProfile.findUnique({
    where: { userId },
    select: { id: true },
  });

  if (!technicianProfile || technicianProfile.id !== technicianId) {
    throw createNotFoundError();
  }

  const availability = await prisma.$transaction(async (tx) => {
    await lockTechnicianSchedule(tx, technicianId);
    const currentSlots = await tx.availability.findMany({ where: { technicianId } });
    validateAvailabilitySlots([...currentSlots, payload]);
    const created = await tx.availability.create({ data: { technicianId, ...payload } });
    await writeAuditLog(tx, { actorId: userId, action: "CREATE", entity: "Availability", targetId: created.id, metadata: { technicianId, dayOfWeek: created.dayOfWeek, startTime: created.startTime, endTime: created.endTime } });
    return created;
  });

  return availability;
};

const getAvailabilityForTechnicianFromDB = async (technicianId: string) => {
  const technician = await prisma.technicianProfile.findFirst({
    where: { id: technicianId, user: { is: { technicianApplication: { is: { status: TechnicianApplicationStatus.APPROVED } } } } },
    select: { id: true },
  });
  if (!technician) throw Object.assign(new Error("Technician is not available"), { statusCode: 404 });
  const availability = await prisma.availability.findMany({
    where: { technicianId },
  });

  return availability;
};

const getSingleAvailabilityFromDB = async (id: string) => {
  const availability = await prisma.availability.findUnique({ where: { id } });

  if (!availability) {
    throw new Error("Availability slot not found");
  }

  return availability;
};

const updateAvailabilityInDB = async (
  id: string,
  payload: TUpdateAvailability,
  userId: string,
  role: Role,
) => {
  const where = await getAvailabilityAccessWhere(id, userId, role);
  const updatedAvailability = await prisma.$transaction(async (tx) => {
    const current = await tx.availability.findFirst({ where });
    if (!current) throw createNotFoundError();
    await lockTechnicianSchedule(tx, current.technicianId);
    const currentSlots = await tx.availability.findMany({ where: { technicianId: current.technicianId } });
    const next = { ...current, ...payload };
    const nextSlots = currentSlots.filter((slot) => slot.id !== id).concat(next);
    validateAvailabilitySlots(nextSlots);
    await ensureExistingBookingsFitSlots(tx, current.technicianId, nextSlots);
    const result = await tx.availability.updateMany({ where, data: payload });

    if (result.count === 0) {
      throw createNotFoundError();
    }

    const updated = await tx.availability.findUniqueOrThrow({
      where: { id },
    });
    await writeAuditLog(tx, { actorId: userId, action: "UPDATE", entity: "Availability", targetId: id, metadata: { technicianId: current.technicianId, changedFields: Object.keys(payload).join(",") } });
    return updated;
  });

  return updatedAvailability;
};

const replaceAvailabilityForTechnicianInDB = async (
  technicianId: string,
  slots: TCreateAvailability[],
  userId: string,
  role: Role,
) => {
  validateAvailabilitySlots(slots);
  return prisma.$transaction(async (tx) => {
    if (role === Role.TECHNICIAN) {
      const technicianProfile = await tx.technicianProfile.findUnique({
        where: { userId },
        select: { id: true },
      });

      if (!technicianProfile || technicianProfile.id !== technicianId) {
        throw createTechnicianProfileNotFoundError();
      }
    } else if (role === Role.ADMIN) {
      const technicianProfile = await tx.technicianProfile.findUnique({
        where: { id: technicianId },
        select: { id: true },
      });

      if (!technicianProfile) {
        throw createTechnicianProfileNotFoundError();
      }
    } else {
      throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
    }

    await lockTechnicianSchedule(tx, technicianId);
    await ensureExistingBookingsFitSlots(tx, technicianId, slots);

    await tx.availability.deleteMany({ where: { technicianId } });
    await tx.availability.createMany({
      data: slots.map((slot) => ({ ...slot, technicianId })),
    });

    await writeAuditLog(tx, { actorId: userId, action: "REPLACE", entity: "Availability", targetId: technicianId, metadata: { slotCount: slots.length } });

    return tx.availability.findMany({
      where: { technicianId },
    });
  });
};

const deleteAvailabilityFromDB = async (
  id: string,
  userId: string,
  role: Role,
) => {
  const where = await getAvailabilityAccessWhere(id, userId, role);
  const deletedAvailability = await prisma.$transaction(async (tx) => {
    const availability = await tx.availability.findFirst({ where });

    if (!availability) {
      throw createNotFoundError();
    }

    await lockTechnicianSchedule(tx, availability.technicianId);
    const nextSlots = await tx.availability.findMany({
      where: { technicianId: availability.technicianId, id: { not: id } },
    });
    await ensureExistingBookingsFitSlots(tx, availability.technicianId, nextSlots);

    const result = await tx.availability.deleteMany({ where });

    if (result.count === 0) {
      throw createNotFoundError();
    }

    await writeAuditLog(tx, { actorId: userId, action: "DELETE", entity: "Availability", targetId: id, metadata: { technicianId: availability.technicianId } });

    return availability;
  });

  return deletedAvailability;
};

export const availabilityService = {
  createAvailabilityIntoDB,
  getAvailabilityForTechnicianFromDB,
  getSingleAvailabilityFromDB,
  replaceAvailabilityForTechnicianInDB,
  updateAvailabilityInDB,
  deleteAvailabilityFromDB,
};
