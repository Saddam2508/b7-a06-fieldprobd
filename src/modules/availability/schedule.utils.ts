import { BookingStatus } from "../../../generated/prisma/enums";
import { Prisma } from "../../../generated/prisma/client";
import { TCreateAvailability } from "./availability.interface";

export const createScheduleConflict = (message: string) =>
  Object.assign(new Error(message), { statusCode: 409 });

export const bookingIntervalsOverlap = (
  firstStart: number,
  firstEnd: number,
  secondStart: number,
  secondEnd: number,
) => firstStart < secondEnd && secondStart < firstEnd;

export const lockTechnicianSchedule = async (
  tx: Prisma.TransactionClient,
  technicianId: string,
) => {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${technicianId}))::text AS lock_result`;
};

export const validateAvailabilitySlots = (slots: TCreateAvailability[]) => {
  const parsed = slots.map((slot) => {
    if (!Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 0 || slot.dayOfWeek > 6) {
      throw Object.assign(new Error("dayOfWeek must be between 0 (Sunday) and 6 (Saturday)"), { statusCode: 400 });
    }
    const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (!timePattern.test(slot.startTime) || !timePattern.test(slot.endTime)) {
      throw Object.assign(new Error("Availability times must use 24-hour HH:mm format"), { statusCode: 400 });
    }
    const [startHour, startMinute] = slot.startTime.split(":").map(Number);
    const [endHour, endMinute] = slot.endTime.split(":").map(Number);
    const start = startHour! * 60 + startMinute!;
    const end = endHour! * 60 + endMinute!;
    if (end <= start) {
      throw Object.assign(new Error("Availability endTime must be later than startTime"), { statusCode: 400 });
    }
    return { dayOfWeek: slot.dayOfWeek, start, end };
  });

  for (let i = 0; i < parsed.length; i++) {
    for (let j = i + 1; j < parsed.length; j++) {
      const a = parsed[i]!;
      const b = parsed[j]!;
      if (a.dayOfWeek === b.dayOfWeek && a.start < b.end && b.start < a.end) {
        throw Object.assign(new Error("Availability intervals cannot overlap"), { statusCode: 400 });
      }
    }
  }
};

export const ensureExistingBookingsFitSlots = async (
  tx: Prisma.TransactionClient,
  technicianId: string,
  slots: TCreateAvailability[],
) => {
  const bookings = await tx.booking.findMany({
    where: {
      technicianId,
      OR: [
        { status: { in: [BookingStatus.PENDING, BookingStatus.ACCEPTED] }, scheduledAt: { gte: new Date() } },
        { status: BookingStatus.IN_PROGRESS },
      ],
    },
    include: { service: { select: { duration: true } } },
  });

  for (const booking of bookings) {
    const duration = booking.service.duration;
    if (duration === null) {
      throw createScheduleConflict("Cannot change availability while a booking has no configured service duration");
    }
    const start = booking.scheduledAt.getUTCHours() * 3_600_000
      + booking.scheduledAt.getUTCMinutes() * 60_000
      + booking.scheduledAt.getUTCSeconds() * 1_000
      + booking.scheduledAt.getUTCMilliseconds();
    const end = start + duration * 60_000;
    const day = booking.scheduledAt.getUTCDay();
    const fits = slots.some((slot) => {
      if (slot.dayOfWeek !== day) return false;
      const [sh, sm] = slot.startTime.split(":").map(Number);
      const [eh, em] = slot.endTime.split(":").map(Number);
      return start >= (sh! * 60 + sm!) * 60_000 && end <= (eh! * 60 + em!) * 60_000;
    });
    if (!fits) {
      throw createScheduleConflict("Availability change would invalidate an existing booking");
    }
  }
};

export const assertIntervalFitsAvailability = (
  slots: TCreateAvailability[],
  scheduledAt: Date,
  duration: number,
) => {
  const endAt = new Date(scheduledAt.getTime() + duration * 60_000);
  if (endAt.getUTCDate() !== scheduledAt.getUTCDate() || endAt.getUTCMonth() !== scheduledAt.getUTCMonth() || endAt.getUTCFullYear() !== scheduledAt.getUTCFullYear()) {
    throw createScheduleConflict("Booking must fit within one UTC calendar day");
  }
  const day = scheduledAt.getUTCDay();
  const start = scheduledAt.getUTCHours() * 3_600_000
    + scheduledAt.getUTCMinutes() * 60_000
    + scheduledAt.getUTCSeconds() * 1_000
    + scheduledAt.getUTCMilliseconds();
  const end = start + duration * 60_000;
  const fits = slots.some((slot) => {
    if (slot.dayOfWeek !== day) return false;
    const [sh, sm] = slot.startTime.split(":").map(Number);
    const [eh, em] = slot.endTime.split(":").map(Number);
    return start >= (sh! * 60 + sm!) * 60_000 && end <= (eh! * 60 + em!) * 60_000;
  });
  if (!fits) throw createScheduleConflict("Booking is outside the technician's availability");
};

export const ensureServiceDurationChangeIsSafe = async (
  tx: Prisma.TransactionClient,
  technicianId: string,
  serviceId: string,
  nextDuration: number,
) => {
  const bookings = await tx.booking.findMany({
    where: {
      technicianId,
      OR: [
        { status: { in: [BookingStatus.PENDING, BookingStatus.ACCEPTED] }, scheduledAt: { gte: new Date() } },
        { status: BookingStatus.IN_PROGRESS },
      ],
    },
    include: { service: { select: { id: true, duration: true } } },
    orderBy: { scheduledAt: "asc" },
  });
  const slots = await tx.availability.findMany({ where: { technicianId } });
  const intervals = bookings.map((booking) => {
    const duration = booking.serviceId === serviceId ? nextDuration : booking.service.duration;
    if (duration === null) {
      throw createScheduleConflict("Cannot change duration while an existing booking has no configured duration");
    }
    assertIntervalFitsAvailability(slots, booking.scheduledAt, duration);
    return {
      start: booking.scheduledAt.getTime(),
      end: booking.scheduledAt.getTime() + duration * 60_000,
    };
  });
  for (let i = 0; i < intervals.length; i++) {
    if (i > 0 && intervals[i]!.start < intervals[i - 1]!.end) {
      throw createScheduleConflict("Duration change would make existing bookings overlap");
    }
  }
};
