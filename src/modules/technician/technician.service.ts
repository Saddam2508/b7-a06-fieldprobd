import { BookingStatus, PaymentStatus } from "../../../generated/prisma/enums";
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
    where: { id },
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
  getTechnicianProfileByUserIdFromDB,
  updateTechnicianProfileByUserIdInDB,
  updateTechnicianProfileInDB,
  deleteTechnicianProfileFromDB,
  getTechnicianDashboardStatsFromDB,
};
