import assert from "node:assert/strict";
import test, { after } from "node:test";
import { BookingStatus } from "../generated/prisma/enums";
import { prisma } from "../src/lib/prisma";
import { bookingService } from "../src/modules/booking/booking.service";
import { overrideMethod } from "./test-mocks";

after(async () => { await prisma.$disconnect(); });

test("simultaneous requests for one technician and interval create only one booking", async (t) => {
  const scheduledAt = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
  scheduledAt.setUTCHours(9, 0, 0, 0);
  const date = scheduledAt.toISOString();
  const slots = [{
    dayOfWeek: scheduledAt.getUTCDay(), startTime: "09:00", endTime: "10:00",
  }];
  const bookings: any[] = [];
  const lockQueues = new Map<string, Promise<void>>();

  overrideMethod(t, prisma, "$transaction", async (callback: any) => {
    const releases: Array<() => void> = [];
    const tx: any = {
      $queryRaw: async (_strings: TemplateStringsArray, technicianId: string) => {
        const previous = lockQueues.get(technicianId) ?? Promise.resolve();
        let release!: () => void;
        const held = new Promise<void>((resolve) => { release = resolve; });
        lockQueues.set(technicianId, previous.then(() => held));
        await previous;
        releases.push(release);
        return [];
      },
      service: {
        findFirst: async () => ({ id: "service-1", technicianId: "tech-1", duration: 30 }),
      },
      technicianProfile: { findUnique: async () => ({ userId: "tech-user-1" }) },
      technicianApplication: { findUnique: async () => ({ status: "APPROVED" }) },
      availability: { findMany: async () => slots },
      booking: {
        findMany: async () => bookings.filter((booking) =>
          [BookingStatus.PENDING, BookingStatus.ACCEPTED, BookingStatus.IN_PROGRESS].includes(booking.status),
        ),
        create: async ({ data }: any) => {
          const created = {
            id: `booking-${bookings.length + 1}`,
            ...data,
            status: BookingStatus.PENDING,
            service: { duration: 30 },
          };
          bookings.push(created);
          return created;
        },
      },
      auditLog: { create: async () => ({ id: "audit" }) },
    };
    try {
      return await callback(tx);
    } finally {
      for (const release of releases) release();
    }
  });

  const results = await Promise.allSettled([
    bookingService.createBookingIntoDB("customer-a", {
      technicianId: "tech-1", serviceId: "service-1", date,
    }),
    bookingService.createBookingIntoDB("customer-b", {
      technicianId: "tech-1", serviceId: "service-1", date,
    }),
  ]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal(bookings.length, 1);
  const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.equal((rejected.reason as any).statusCode, 409);
});
