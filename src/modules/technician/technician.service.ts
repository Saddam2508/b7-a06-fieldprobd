import { BookingStatus, PaymentStatus, TechnicianApplicationStatus } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";
import {
  TCreateTechnicianProfile,
  TUpdateTechnicianProfile,
} from "./technician.interface";
import { Role } from "../../../generated/prisma/enums";
import {
  ensureExistingBookingsFitSlots,
  lockTechnicianSchedule,
  validateAvailabilitySlots,
} from "../availability/schedule.utils";
import { getBookableServiceDuration } from "../booking/service-duration.utils";

const createNotFoundError = () =>
  Object.assign(new Error("Technician profile not found"), {
    statusCode: 404,
  });

const getTechnicianProfileAccessWhere = (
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

  return { id, userId };
};

// ============================================
// Create Technician Profile
// ============================================

const createTechnicianProfileIntoDB = async (
  userId: string,
  payload: TCreateTechnicianProfile,
) => {
  const existing = await prisma.technicianProfile.findUnique({
    where: { userId },
  });

  if (existing) {
    throw new Error("Technician profile already exists for this user");
  }

  const { availability, ...profileData } = payload;
  if (availability !== undefined) validateAvailabilitySlots(availability);

  const technicianProfile = await prisma.technicianProfile.create({
    data: {
      userId,
      ...profileData,

      ...(availability !== undefined && {
        availability: {
          create: availability.map((item) => ({
            dayOfWeek: item.dayOfWeek,
            startTime: item.startTime,
            endTime: item.endTime,
          })),
        },
      }),
    },
    include: {
      availability: true,
      services: { where: { deletedAt: null } },
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  return technicianProfile;
};

// ============================================
// Get All Technician Profiles
// ============================================

const getAllTechnicianProfilesFromDB = async (filters: {
  page: number; limit: number; search?: string; location?: string;
  rating?: number; sortBy?: "createdAt" | "avgRating" | "hourlyRate"; sortOrder?: "asc" | "desc";
}) => {
  const where = {
    ...(filters.location && { location: { contains: filters.location, mode: "insensitive" as const } }),
    ...(filters.rating !== undefined && { avgRating: { gte: filters.rating } }),
    user: { is: { technicianApplication: { is: { status: TechnicianApplicationStatus.APPROVED } } } },
    ...(filters.search && { OR: [
      { location: { contains: filters.search, mode: "insensitive" as const } },
      { skills: { has: filters.search } },
      { user: { name: { contains: filters.search, mode: "insensitive" as const } } },
    ] }),
  };
  const order = filters.sortOrder ?? "desc";
  const orderBy = filters.sortBy === "avgRating"
    ? { avgRating: order }
    : filters.sortBy === "hourlyRate"
      ? { hourlyRate: order }
      : { createdAt: order };
  const [technicians, total] = await Promise.all([prisma.technicianProfile.findMany({
    where,
    skip: (filters.page - 1) * filters.limit,
    take: filters.limit,
    orderBy,
    include: {
      user: {
        select: {
          id: true,
          name: true,
        },
      },
      services: { where: { deletedAt: null } },
      availability: true,
    },
  }), prisma.technicianProfile.count({ where })]);

  return { technicians, page: filters.page, limit: filters.limit, total, totalPages: Math.ceil(total / filters.limit) };
};

// ============================================
// Get Single Technician Profile
// ============================================

const getSingleTechnicianProfileFromDB = async (id: string) => {
  const technician = await prisma.technicianProfile.findUnique({
      where: { id, user: { is: { technicianApplication: { is: { status: TechnicianApplicationStatus.APPROVED } } } } },
    include: {
      user: {
        select: {
          id: true,
          name: true,
        },
      },
      services: { where: { deletedAt: null } },
      availability: true,
      reviews: true,
    },
  });

  if (!technician) {
    throw new Error("Technician profile not found");
  }

  return technician;
};

const getAvailableSlotsFromDB = async (technicianId: string, serviceId: string, fromValue?: string, toValue?: string) => {
  const from = fromValue ? new Date(fromValue) : new Date();
  const to = toValue ? new Date(toValue) : new Date(from.getTime() + 14 * 24 * 60 * 60 * 1000);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from || to.getTime() - from.getTime() > 31 * 24 * 60 * 60 * 1000) {
    throw Object.assign(new Error("The availability range must be valid and no longer than 31 days"), { statusCode: 400 });
  }
  const [technician, service] = await Promise.all([
    prisma.technicianProfile.findFirst({
      where: { id: technicianId, user: { is: { technicianApplication: { is: { status: TechnicianApplicationStatus.APPROVED } } } } },
      include: { availability: true },
    }),
    prisma.service.findFirst({ where: { id: serviceId, technicianId, deletedAt: null }, select: { duration: true } }),
  ]);
  if (!technician || !service) throw Object.assign(new Error("Approved technician service not found"), { statusCode: 404 });
  const duration = getBookableServiceDuration(service.duration);
  const bookings = await prisma.booking.findMany({
    where: { technicianId, status: { in: [BookingStatus.PENDING, BookingStatus.ACCEPTED, BookingStatus.IN_PROGRESS] }, scheduledAt: { lt: to } },
    include: { service: { select: { duration: true } } },
  });
  const result: Array<{ startAt: string; endAt: string }> = [];
  const firstDay = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const lastDay = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  for (let dayStart = firstDay; dayStart <= lastDay; dayStart += 86_400_000) {
    const dayOfWeek = new Date(dayStart).getUTCDay();
    const daySlots = technician.availability.filter((slot) => slot.dayOfWeek === dayOfWeek);
    for (const slot of daySlots) {
      const [startHour, startMinute] = slot.startTime.split(":").map(Number);
      const [endHour, endMinute] = slot.endTime.split(":").map(Number);
      const slotStart = startHour! * 60 + startMinute!;
      const slotEnd = endHour! * 60 + endMinute!;
      for (let minute = slotStart; minute + duration <= slotEnd; minute += 15) {
        const startAt = new Date(dayStart + minute * 60_000);
        const endAt = new Date(startAt.getTime() + duration * 60_000);
        if (startAt < from || startAt <= new Date() || startAt >= to) continue;
        const collision = bookings.some((booking) => {
          if (!booking.service.duration) return true;
          const bookingEnd = booking.scheduledAt.getTime() + booking.service.duration * 60_000;
          return startAt.getTime() < bookingEnd && booking.scheduledAt.getTime() < endAt.getTime();
        });
        if (!collision) result.push({ startAt: startAt.toISOString(), endAt: endAt.toISOString() });
      }
    }
  }
  return result;
};

// ============================================
// Update Technician Profile By ID
// ============================================

const updateTechnicianProfileInDB = async (
  id: string,
  payload: TUpdateTechnicianProfile,
  userId: string,
  role: Role,
) => {
  const { availability, ...profileData } = payload;
  const where = getTechnicianProfileAccessWhere(id, userId, role);

  const updatedTechnician = await prisma.$transaction(async (tx) => {
    // Update technician profile
    const result = await tx.technicianProfile.updateMany({
      where,
      data: profileData,
    });

    if (result.count === 0) {
      throw createNotFoundError();
    }

    const technicianId = id;

    // Update availability only when provided
    if (availability !== undefined) {
      await lockTechnicianSchedule(tx, technicianId);
      await ensureExistingBookingsFitSlots(tx, technicianId, availability);
      // Delete previous availability records
      await tx.availability.deleteMany({
        where: {
          technicianId,
        },
      });

      // Create new availability records
      if (availability.length > 0) {
        await tx.availability.createMany({
          data: availability.map((item) => ({
            technicianId,
            dayOfWeek: item.dayOfWeek,
            startTime: item.startTime,
            endTime: item.endTime,
          })),
        });
      }
    }

    // Return updated technician profile
    return tx.technicianProfile.findUniqueOrThrow({
      where: { id: technicianId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
        services: { where: { deletedAt: null } },
        availability: true,
        reviews: true,
      },
    });
  });

  return updatedTechnician;
};

// ============================================
// Get Technician Profile By User ID
// ============================================

const getTechnicianProfileByUserIdFromDB = async (userId: string) => {
  const technician = await prisma.technicianProfile.findUnique({
    where: { userId },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      services: { where: { deletedAt: null } },
      availability: true,
      reviews: true,
    },
  });

  if (!technician) {
    throw new Error("Technician profile not found for this user");
  }

  return technician;
};

// ============================================
// Update Technician Profile By User ID
// ============================================

const updateTechnicianProfileByUserIdInDB = async (
  userId: string,
  payload: TUpdateTechnicianProfile,
) => {
  const technician = await getTechnicianProfileByUserIdFromDB(userId);

  const { availability, ...profileData } = payload;
  if (availability !== undefined) validateAvailabilitySlots(availability);

  const updatedTechnician = await prisma.$transaction(async (tx) => {
    // Update technician profile
    await tx.technicianProfile.update({
      where: {
        id: technician.id,
      },
      data: profileData,
    });

    // Update availability only when provided
    if (availability !== undefined) {
      await lockTechnicianSchedule(tx, technician.id);
      await ensureExistingBookingsFitSlots(tx, technician.id, availability);
      // Delete previous availability records
      await tx.availability.deleteMany({
        where: {
          technicianId: technician.id,
        },
      });

      // Create new availability records
      if (availability.length > 0) {
        await tx.availability.createMany({
          data: availability.map((item) => ({
            technicianId: technician.id,
            dayOfWeek: item.dayOfWeek,
            startTime: item.startTime,
            endTime: item.endTime,
          })),
        });
      }
    }

    // Return updated technician profile
    return tx.technicianProfile.findUniqueOrThrow({
      where: {
        id: technician.id,
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
          },
        },
        services: { where: { deletedAt: null } },
        availability: true,
        reviews: true,
      },
    });
  });

  return updatedTechnician;
};

// ============================================
// Delete Technician Profile
// ============================================

const deleteTechnicianProfileFromDB = async (
  id: string,
  userId: string,
  role: Role,
) => {
  const where = getTechnicianProfileAccessWhere(id, userId, role);
  const deletedTechnician = await prisma.$transaction(async (tx) => {
    const technician = await tx.technicianProfile.findFirst({ where });

    if (!technician) {
      throw createNotFoundError();
    }

    const result = await tx.technicianProfile.deleteMany({ where });

    if (result.count === 0) {
      throw createNotFoundError();
    }

    return technician;
  });

  return deletedTechnician;
};

const getTechnicianDashboardStatsFromDB = async (userId: string) => {
  const technicianProfile = await prisma.technicianProfile.findUnique({
    where: { userId },
    select: { id: true },
  });

  if (!technicianProfile) {
    throw new Error("Technician profile not found");
  }

  const technicianId = technicianProfile.id;
  const now = new Date();

  const [
    totalServices,
    pendingRequests,
    upcomingJobs,
    completedJobs,
    earnings,
  ] = await Promise.all([
    prisma.service.count({
      where: { technicianId, deletedAt: null },
    }),

    prisma.booking.count({
      where: {
        technicianId,
        status: BookingStatus.PENDING,
      },
    }),

    prisma.booking.count({
      where: {
        technicianId,
        status: BookingStatus.ACCEPTED,
        scheduledAt: { gte: now },
      },
    }),

    prisma.booking.count({
      where: {
        technicianId,
        status: BookingStatus.COMPLETED,
      },
    }),

    prisma.payment.aggregate({
      where: {
        status: PaymentStatus.PAID,
        booking: {
          is: { technicianId },
        },
      },
      _sum: {
        amount: true,
      },
    }),
  ]);

  return {
    totalServices,
    pendingRequests,
    upcomingJobs,
    completedJobs,
    totalEarnings: earnings._sum.amount ?? 0,
  };
};

// ============================================
// Export Technician Services
// ============================================

export const technicianService = {
  createTechnicianProfileIntoDB,
  getAllTechnicianProfilesFromDB,
  getSingleTechnicianProfileFromDB,
  getAvailableSlotsFromDB,
  getTechnicianProfileByUserIdFromDB,
  updateTechnicianProfileByUserIdInDB,
  updateTechnicianProfileInDB,
  deleteTechnicianProfileFromDB,
  getTechnicianDashboardStatsFromDB,
};
