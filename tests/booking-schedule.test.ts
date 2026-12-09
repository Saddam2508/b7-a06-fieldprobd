import assert from "node:assert/strict";
import test, { after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { BookingStatus } from "../generated/prisma/enums";
import {
  assertIntervalFitsAvailability,
  bookingIntervalsOverlap,
  lockTechnicianSchedule,
  validateAvailabilitySlots,
} from "../src/modules/availability/schedule.utils";
import { isBookingStatusTransitionAllowed } from "../src/modules/booking/booking.service";
import { withBookingEndAt } from "../src/modules/booking/booking.response";
import { getBookableServiceDuration } from "../src/modules/booking/service-duration.utils";
import { serviceCreateSchema, serviceUpdateSchema } from "../src/validation/schemas";

after(async () => { await prisma.$disconnect(); });

test("booking intervals allow adjacent boundaries and detect real overlap", () => {
  assert.equal(bookingIntervalsOverlap(0, 60, 60, 120), false);
  assert.equal(bookingIntervalsOverlap(0, 61, 60, 120), true);
  assert.equal(bookingIntervalsOverlap(60, 120, 0, 61), true);
});

test("booking duration fits UTC availability including exact end boundary", () => {
  const slots = [{ dayOfWeek: 1, startTime: "09:00", endTime: "10:00" }];
  assert.doesNotThrow(() => assertIntervalFitsAvailability(slots, new Date("2026-01-05T09:00:00Z"), 60));
  assert.doesNotThrow(() => assertIntervalFitsAvailability(slots, new Date("2026-01-05T14:30:00+05:00"), 30));
  assert.throws(() => assertIntervalFitsAvailability(slots, new Date("2026-01-05T09:01:00Z"), 60), { statusCode: 409 });
  assert.throws(() => assertIntervalFitsAvailability(slots, new Date("2026-01-05T23:30:00Z"), 60), { statusCode: 409 });
});

test("availability rejects overlapping intervals but allows adjacent ones", () => {
  assert.doesNotThrow(() => validateAvailabilitySlots([
    { dayOfWeek: 1, startTime: "09:00", endTime: "10:00" },
    { dayOfWeek: 1, startTime: "10:00", endTime: "11:00" },
  ]));
  assert.throws(() => validateAvailabilitySlots([
    { dayOfWeek: 1, startTime: "09:00", endTime: "10:01" },
    { dayOfWeek: 1, startTime: "10:00", endTime: "11:00" },
  ]), { statusCode: 400 });
});

test("booking API endAt is derived from the selected service duration", () => {
  const booking = withBookingEndAt({
    scheduledAt: new Date("2026-01-05T09:00:00Z"),
    service: { duration: 45 },
    id: "booking-id",
  });
  assert.ok(booking.endAt);
  assert.equal(booking.endAt.toISOString(), "2026-01-05T09:45:00.000Z");
  assert.equal(withBookingEndAt({
    scheduledAt: new Date("2026-01-05T09:00:00Z"),
    service: { duration: null },
  }).endAt, null);
});

test("legacy services with missing or invalid durations cannot be booked", () => {
  assert.throws(() => getBookableServiceDuration(null), {
    statusCode: 409,
    message: /duration has not been configured/i,
  });
  for (const duration of [0, -1, 1.5, 1441]) {
    assert.throws(() => getBookableServiceDuration(duration), {
      statusCode: 409,
      message: /duration is invalid/i,
    });
  }
  assert.equal(getBookableServiceDuration(1), 1);
  assert.equal(getBookableServiceDuration(1440), 1440);
});

test("service creation requires duration and service updates can backfill it", () => {
  const create = { categoryId: "category", title: "Repair", price: 10 };
  assert.equal(serviceCreateSchema.safeParse(create).success, false);
  assert.equal(serviceCreateSchema.safeParse({ ...create, duration: 60 }).success, true);
  assert.equal(serviceCreateSchema.safeParse({ ...create, duration: 0 }).success, false);
  assert.deepEqual(serviceUpdateSchema.parse({ duration: 60 }), { duration: 60 });
  assert.equal(serviceUpdateSchema.safeParse({ duration: 1441 }).success, false);
});

test("booking status transition table rejects invalid and repeated transitions", () => {
  assert.equal(isBookingStatusTransitionAllowed(BookingStatus.PENDING, BookingStatus.ACCEPTED), true);
  assert.equal(isBookingStatusTransitionAllowed(BookingStatus.PENDING, BookingStatus.COMPLETED), false);
  assert.equal(isBookingStatusTransitionAllowed(BookingStatus.ACCEPTED, BookingStatus.ACCEPTED), false);
  assert.equal(isBookingStatusTransitionAllowed(BookingStatus.COMPLETED, BookingStatus.CANCELLED), false);
});

test("technician schedule writes request a PostgreSQL transaction advisory lock as a supported scalar", async () => {
  let query = "";
  let values: unknown[] = [];
  const tx = {
    $queryRaw(strings: TemplateStringsArray, ...params: unknown[]) {
      query = strings.join("?");
      values = params;
      return Promise.resolve([]);
    },
  };
  await lockTechnicianSchedule(tx as never, "technician-123");
  assert.match(query, /pg_advisory_xact_lock/);
  assert.match(query, /::text\s+AS\s+lock_result/);
  assert.deepEqual(values, ["technician-123"]);
});
