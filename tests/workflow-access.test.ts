import assert from "node:assert/strict";
import test, { after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { reviewService } from "../src/modules/review/review.service";
import { technicianService } from "../src/modules/technician/technician.service";
import { overrideMethod } from "./test-mocks";

after(async () => { await prisma.$disconnect(); });

test("customer review retrieval scopes Prisma query to the signed-in customer", async (t) => {
  let query: any;
  overrideMethod(t, prisma.review, "findMany", async (args: any) => { query = args; return []; });
  await reviewService.getMyReviewsFromDB("customer-1");
  assert.deepEqual(query.where, { customerId: "customer-1" });
});

test("available technician slots exclude conflicting bookings and fit the configured duration", async (t) => {
  const date = new Date();
  const from = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 2));
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  overrideMethod(t, prisma.technicianProfile, "findFirst", async () => ({
    availability: [{ dayOfWeek: from.getUTCDay(), startTime: "09:00", endTime: "10:00" }],
  }));
  overrideMethod(t, prisma.service, "findFirst", async () => ({ duration: 30 }));
  overrideMethod(t, prisma.booking, "findMany", async () => [{
    scheduledAt: new Date(from.getTime() + 9 * 60 * 60 * 1000 + 30 * 60 * 1000),
    service: { duration: 30 },
  }]);

  const slots = await technicianService.getAvailableSlotsFromDB("tech-1", "service-1", from.toISOString(), to.toISOString());
  assert.deepEqual(slots, [{
    startAt: new Date(from.getTime() + 9 * 60 * 60 * 1000).toISOString(),
    endAt: new Date(from.getTime() + 9.5 * 60 * 60 * 1000).toISOString(),
  }]);
});
