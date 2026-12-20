import { BookingStatus, Role, TechnicianApplicationStatus } from "../../../generated/prisma/enums";
import { Prisma } from "../../../generated/prisma/client";
import {
  assertIntervalFitsAvailability,
  bookingIntervalsOverlap,
  createScheduleConflict,
  lockTechnicianSchedule,
} from "../availability/schedule.utils";
import { writeAuditLog } from "../admin/auditLog.service";
import { withBookingEndAt, withBookingEndAtList } from "./booking.response";
import { getBookableServiceDuration } from "./service-duration.utils";
import { prisma } from "../../lib/prisma";
import {
  TCreateBooking,
  TUpdateBooking,
  TUpdateBookingStatus,
} from "./booking.interface";

const createNotFoundError = () =>
  Object.assign(new Error("Booking not found"), { statusCode: 404 });

const createInvalidBookingStatusTransitionError = () =>
  Object.assign(new Error("Booking status transition is not allowed"), {
    statusCode: 409,
  });

const allowedPreviousStatuses: Partial<Record<BookingStatus, BookingStatus[]>> = {
  [BookingStatus.ACCEPTED]: [BookingStatus.PENDING],
  [BookingStatus.DECLINED]: [BookingStatus.PENDING],
  [BookingStatus.CANCELLED]: [
    BookingStatus.PENDING,
    BookingStatus.ACCEPTED,
  ],
  [BookingStatus.IN_PROGRESS]: [BookingStatus.ACCEPTED],
  [BookingStatus.COMPLETED]: [BookingStatus.IN_PROGRESS],
};

export const isBookingStatusTransitionAllowed = (
  from: BookingStatus,
  to: BookingStatus,
) => allowedPreviousStatuses[to]?.includes(from) ?? false;

const blockingStatuses: BookingStatus[] = [
  BookingStatus.PENDING,
  BookingStatus.ACCEPTED,
  BookingStatus.IN_PROGRESS,
];

const assertBookingFitsAvailability = async (
  tx: Prisma.TransactionClient,
  technicianId: string,
  scheduledAt: Date,
  duration: number,
) => {
  const slots = await tx.availability.findMany({ where: { technicianId } });
  assertIntervalFitsAvailability(slots, scheduledAt, duration);
};

const assertNoBookingOverlap = async (
  tx: Prisma.TransactionClient,
  technicianId: string,
  scheduledAt: Date,
  duration: number,
  excludeBookingId?: string,
) => {
  const proposedStart = scheduledAt.getTime();
  const proposedEnd = proposedStart + duration * 60_000;
  const candidates = await tx.booking.findMany({
    where: {
      technicianId,
      status: { in: blockingStatuses },
      scheduledAt: { lt: new Date(proposedEnd) },
      ...(excludeBookingId && { id: { not: excludeBookingId } }),
    },
    include: { service: { select: { duration: true } } },
  });

  const overlaps = candidates.some((booking) => {
    const existingDuration = booking.service.duration;
    if (existingDuration === null) return true;
    const existingEnd = booking.scheduledAt.getTime() + existingDuration * 60_000;
    return bookingIntervalsOverlap(
      proposedStart,
      proposedEnd,
      booking.scheduledAt.getTime(),
      existingEnd,
    );
  });

  if (overlaps) {
    throw createScheduleConflict("Technician already has a booking during this time");
  }
};

const createBookingIntoDB = async (
  customerId: string,
  payload: TCreateBooking,
) => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(payload.date)) {
    throw Object.assign(new Error("Booking date must be an ISO timestamp with a timezone"), { statusCode: 400 });
  }
  const scheduledAt = new Date(payload.date);

  // Validate booking date
  if (Number.isNaN(scheduledAt.getTime())) {
    throw new Error("Invalid booking date");
  }

  if (scheduledAt.getTime() <= Date.now()) {
    throw Object.assign(new Error("Booking must be scheduled in the future"), { statusCode: 400 });
  }

  const booking = await prisma.$transaction(async (tx) => {
    await lockTechnicianSchedule(tx, payload.technicianId);
    const service = await tx.service.findFirst({
      where: { id: payload.serviceId, deletedAt: null },
      select: { id: true, technicianId: true, duration: true },
    });
    if (!service || service.technicianId !== payload.technicianId) {
      throw createNotFoundError();
    }
    const technician = await tx.technicianProfile.findUnique({ where: { id: payload.technicianId }, select: { userId: true } });
    const application = technician ? await tx.technicianApplication.findUnique({ where: { userId: technician.userId }, select: { status: true } }) : null;
    if (application?.status !== TechnicianApplicationStatus.APPROVED) {
      throw Object.assign(new Error("Technician credential approval is required to accept bookings"), { statusCode: 403 });
    }
    const duration = getBookableServiceDuration(service.duration);

    await assertBookingFitsAvailability(tx, payload.technicianId, scheduledAt, duration);
    await assertNoBookingOverlap(tx, payload.technicianId, scheduledAt, duration);

    const created = await tx.booking.create({
      data: {
        customerId,
        technicianId: payload.technicianId,
        serviceId: payload.serviceId,
        scheduledAt,
      },
      include: { service: { select: { duration: true } } },
    });
    await writeAuditLog(tx, {
      actorId: customerId,
      action: "CREATE",
      entity: "Booking",
      targetId: created.id,
      metadata: { serviceId: created.serviceId, technicianId: created.technicianId },
    });

    return {
      ...created,
      endAt: new Date(scheduledAt.getTime() + duration * 60_000),
    };
  });

  return booking;
};

const getAllBookingsFromDB = async (page = 1, limit = 20) => {
  const [rows, total] = await Promise.all([prisma.booking.findMany({
    skip: (page - 1) * limit,
    take: limit,
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      technician: {
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
              createdAt: true,
              updatedAt: true,
            },
          },
        },
      },
      service: true,
      payment: { omit: { stripeCustomerId: true, stripeSessionId: true, stripeSubscriptionId: true } },
      review: true,
    },
    orderBy: {
      createdAt: "desc",
    },
  }), prisma.booking.count()]);
  return { bookings: withBookingEndAtList(rows), page, limit, total, totalPages: Math.ceil(total / limit) };
};

const getSingleBookingFromDB = async (id: string) => {
  const booking = await prisma.booking.findUnique({
    where: { id },
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      technician: true,
      service: true,
      payment: { omit: { stripeCustomerId: true, stripeSessionId: true, stripeSubscriptionId: true } },
      review: true,
    },
  });

  if (!booking) {
    throw createNotFoundError();
  }

  return withBookingEndAt(booking);
};

const getSingleBookingForUserFromDB = async (
  bookingId: string,
  userId: string,
  role: Role,
) => {
  let where: { id: string; customerId?: string; technicianId?: string };
  if (role === Role.TECHNICIAN) {
    const technicianProfile = await prisma.technicianProfile.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!technicianProfile) {
      throw createNotFoundError();
    }

    where = { id: bookingId, technicianId: technicianProfile.id };
  } else if (role === Role.CUSTOMER) {
    where = { id: bookingId, customerId: userId };
  } else if (role === Role.ADMIN) {
    where = { id: bookingId };
  } else {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  const booking = await prisma.booking.findFirst({
    where,
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      technician: true,
      service: true,
      payment: { omit: { stripeCustomerId: true, stripeSessionId: true, stripeSubscriptionId: true } },
      review: true,
    },
  });

  if (!booking) {
    throw createNotFoundError();
  }

  return withBookingEndAt(booking);
};

const updateBookingInDB = async (
  id: string,
  payload: TUpdateBooking,
  userId: string,
  role: Role,
) => {
  let where: { id: string; customerId?: string };
  if (role === Role.ADMIN) {
    where = { id };
  } else if (role === Role.CUSTOMER) {
    where = { id, customerId: userId };
  } else {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  if (!payload.scheduledAt) {
    throw Object.assign(new Error("A scheduledAt timestamp is required"), { statusCode: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(payload.scheduledAt)) {
    throw Object.assign(new Error("Booking date must be an ISO timestamp with a timezone"), { statusCode: 400 });
  }
  const scheduledAt = new Date(payload.scheduledAt);
  if (Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() <= Date.now()) {
    throw Object.assign(new Error("Booking must be scheduled in the future using a valid timestamp"), { statusCode: 400 });
  }

  const updatedBooking = await prisma.$transaction(async (tx) => {
    const existing = await tx.booking.findFirst({ where });
    if (!existing) throw createNotFoundError();
    await lockTechnicianSchedule(tx, existing.technicianId);

    const booking = await tx.booking.findFirst({
      where,
      include: { service: { select: { duration: true } } },
    });
    if (!booking) throw createNotFoundError();
    if (!blockingStatuses.includes(booking.status)) {
      throw createScheduleConflict("Only active bookings can be rescheduled");
    }
    const duration = getBookableServiceDuration(booking.service.duration);
    await assertBookingFitsAvailability(tx, booking.technicianId, scheduledAt, duration);
    await assertNoBookingOverlap(tx, booking.technicianId, scheduledAt, duration, id);

    const result = await tx.booking.updateMany({
      where: { ...where, status: { in: blockingStatuses } },
      data: { scheduledAt },
    });
    if (result.count === 0) throw createScheduleConflict("Booking changed while being rescheduled");
    await writeAuditLog(tx, {
      actorId: userId,
      action: "RESCHEDULE",
      entity: "Booking",
      targetId: id,
      metadata: { from: existing.scheduledAt.toISOString(), to: scheduledAt.toISOString() },
    });
    return {
      ...await tx.booking.findUniqueOrThrow({ where: { id } }),
      endAt: new Date(scheduledAt.getTime() + duration * 60_000),
    };
  });

  return updatedBooking;
};

const updateBookingStatusInDB = async (
  id: string,
  payload: TUpdateBookingStatus,
  userId: string,
  role: Role,
) => {
  if (role === Role.TECHNICIAN) {
    const profile = await prisma.technicianProfile.findUnique({ where: { userId }, select: { userId: true } });
    if (!profile) throw createNotFoundError();
    const application = await prisma.technicianApplication.findUnique({ where: { userId: profile.userId }, select: { status: true } });
    if (application?.status !== TechnicianApplicationStatus.APPROVED) {
      throw Object.assign(new Error("Technician credential approval is required to manage jobs"), { statusCode: 403 });
    }
  }
  if (![Role.ADMIN, Role.CUSTOMER, Role.TECHNICIAN].includes(role)) {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  if (role === Role.CUSTOMER && payload.status !== BookingStatus.CANCELLED) {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }
  const technicianAllowedStatuses: BookingStatus[] = [
    BookingStatus.ACCEPTED,
    BookingStatus.DECLINED,
    BookingStatus.IN_PROGRESS,
    BookingStatus.COMPLETED,
  ];
  if (
    role === Role.TECHNICIAN &&
    !technicianAllowedStatuses.includes(payload.status)
  ) {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  const previousStatuses = (Object.values(BookingStatus) as BookingStatus[])
    .filter((previousStatus) => isBookingStatusTransitionAllowed(previousStatus, payload.status));
  if (previousStatuses.length === 0) {
    throw createInvalidBookingStatusTransitionError();
  }

  return prisma.$transaction(async (tx) => {
    let where: { id: string; customerId?: string; technicianId?: string };

    if (role === Role.ADMIN) {
      where = { id };
    } else if (role === Role.CUSTOMER) {
      where = { id, customerId: userId };
    } else if (role === Role.TECHNICIAN) {
      const technicianProfile = await tx.technicianProfile.findUnique({
        where: { userId },
        select: { id: true },
      });

      if (!technicianProfile) {
        throw createNotFoundError();
      }

      where = { id, technicianId: technicianProfile.id };
    } else {
      throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
    }

    const previousBooking = await tx.booking.findFirst({ where, select: { status: true } });

    const result = await tx.booking.updateMany({
      where: {
        ...where,
        status: { in: previousStatuses },
      },
      data: { status: payload.status },
    });

    if (result.count === 0) {
      const booking = await tx.booking.findFirst({
        where,
        select: { id: true },
      });

      if (!booking) {
        throw createNotFoundError();
      }

      throw createInvalidBookingStatusTransitionError();
    }

    await writeAuditLog(tx, {
      actorId: userId,
      action: "STATUS_CHANGE",
      entity: "Booking",
      targetId: id,
      metadata: { from: previousBooking?.status ?? "unknown", to: payload.status },
    });

    const updated = await tx.booking.findUniqueOrThrow({
      where: { id },
      include: { service: { select: { duration: true } } },
    });
    return withBookingEndAt(updated);
  });
};

const getBookingsForTechnicianUserFromDB = async (userId: string, page = 1, limit = 20) => {
  const technicianProfile = await prisma.technicianProfile.findUnique({
    where: { userId },
  });

  if (!technicianProfile) {
    throw new Error("Technician profile not found for this user");
  }

  const where = { technicianId: technicianProfile.id };
  const [rows, total] = await Promise.all([prisma.booking.findMany({
    where,
    skip: (page - 1) * limit,
    take: limit,
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      service: true,
      payment: { omit: { stripeCustomerId: true, stripeSessionId: true, stripeSubscriptionId: true } },
      review: true,
    },
  }), prisma.booking.count({ where })]);

  return { bookings: withBookingEndAtList(rows), page, limit, total, totalPages: Math.ceil(total / limit) };
};

const updateBookingStatusForTechnicianUserInDB = async (
  userId: string,
  bookingId: string,
  payload: TUpdateBookingStatus,
) => {
  return updateBookingStatusInDB(
    bookingId,
    payload,
    userId,
    Role.TECHNICIAN,
  );
};

const deleteBookingFromDB = async (
  id: string,
  userId: string,
  role: Role,
) => {
  let where: { id: string; customerId?: string };
  if (role === Role.ADMIN) {
    where = { id };
  } else if (role === Role.CUSTOMER) {
    where = { id, customerId: userId };
  } else {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  const deletedBooking = await prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findFirst({ where });

    if (!booking) {
      throw createNotFoundError();
    }

    const result = await tx.booking.deleteMany({ where });

    if (result.count === 0) {
      throw createNotFoundError();
    }

    await writeAuditLog(tx, {
      actorId: userId,
      action: "DELETE",
      entity: "Booking",
      targetId: id,
      metadata: { status: booking.status },
    });

    return booking;
  });

  return deletedBooking;
};

const getBookingsForCustomerUserFromDB = async (userId: string, page = 1, limit = 20) => {
  const where = { customerId: userId };
  const [rows, total] = await Promise.all([prisma.booking.findMany({
    where,
    skip: (page - 1) * limit,
    take: limit,
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      technician: true,
      service: true,
      payment: { omit: { stripeCustomerId: true, stripeSessionId: true, stripeSubscriptionId: true } },
      review: true,
    },
    orderBy: {
      createdAt: "desc",
    },
  }), prisma.booking.count({ where })]);
  return { bookings: withBookingEndAtList(rows), page, limit, total, totalPages: Math.ceil(total / limit) };
};

const cancelBookingForCustomerUserFromDB = async (
  bookingId: string,
  userId: string,
  role: Role,
) => {
  if (role !== Role.CUSTOMER) {
    throw Object.assign(new Error("Forbidden"), { statusCode: 403 });
  }

  await updateBookingStatusInDB(
    bookingId,
    { status: BookingStatus.CANCELLED },
    userId,
    role,
  );

  const booking = await prisma.booking.findUniqueOrThrow({
    where: { id: bookingId },
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      technician: true,
      service: true,
      payment: { omit: { stripeCustomerId: true, stripeSessionId: true, stripeSubscriptionId: true } },
      review: true,
    },
  });
  return withBookingEndAt(booking);
};

export const bookingService = {
  createBookingIntoDB,
  getAllBookingsFromDB,
  getSingleBookingFromDB,
  getSingleBookingForUserFromDB,
  getBookingsForTechnicianUserFromDB,
  updateBookingStatusForTechnicianUserInDB,
  updateBookingInDB,
  updateBookingStatusInDB,
  deleteBookingFromDB,
  getBookingsForCustomerUserFromDB,
  cancelBookingForCustomerUserFromDB,
};
