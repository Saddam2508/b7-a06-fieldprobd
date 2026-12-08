import assert from "node:assert/strict";
import test, { after } from "node:test";
import { randomUUID } from "node:crypto";
import { Role } from "../generated/prisma/enums";
import { prisma } from "../src/lib/prisma";
import { bookingService } from "../src/modules/booking/booking.service";

const testDatabaseConfigured = Boolean(process.env.TEST_DATABASE_URL);

after(async () => { await prisma.$disconnect(); });

test("PostgreSQL advisory lock prevents concurrent double booking", {
  skip: testDatabaseConfigured ? false : "Set TEST_DATABASE_URL to a disposable migrated PostgreSQL database",
}, async () => {
  await prisma.$connect();
  const suffix = randomUUID();
  const emailFor = (role: string) => `${role}-${suffix}@fieldprobd.test`;
  let userIds: string[] = [];
  let technicianId: string | undefined;
  let categoryId: string | undefined;
  let serviceId: string | undefined;

  try {
    const users = [];
    const customerA = await prisma.user.create({ data: { name: "Test Customer A", email: emailFor("customer-a"), password: "test-hash", isEmailVerified: true } });
    users.push(customerA);
    userIds.push(customerA.id);
    const customerB = await prisma.user.create({ data: { name: "Test Customer B", email: emailFor("customer-b"), password: "test-hash", isEmailVerified: true } });
    users.push(customerB);
    userIds.push(customerB.id);
    const technicianUser = await prisma.user.create({ data: { name: "Test Technician", email: emailFor("technician"), password: "test-hash", role: Role.TECHNICIAN, isEmailVerified: true } });
    users.push(technicianUser);
    userIds.push(technicianUser.id);
    const technician = await prisma.technicianProfile.create({
      data: { userId: users[2]!.id, skills: ["test"], hourlyRate: 1, location: "test" },
    });
    technicianId = technician.id;
    const category = await prisma.serviceCategory.create({ data: { name: `Test-${suffix}` } });
    categoryId = category.id;
    const service = await prisma.service.create({
      data: { technicianId, categoryId, title: "Concurrency fixture", price: 1, duration: 30 },
    });
    serviceId = service.id;

    const scheduledAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    scheduledAt.setUTCHours(9, 0, 0, 0);
    await prisma.availability.create({
      data: {
        technicianId,
        dayOfWeek: scheduledAt.getUTCDay(),
        startTime: "09:00",
        endTime: "10:00",
      },
    });

    const attempts = await Promise.allSettled(users.slice(0, 2).map((user) =>
      bookingService.createBookingIntoDB(user.id, {
        technicianId: technicianId!,
        serviceId: serviceId!,
        date: scheduledAt.toISOString(),
      }),
    ));
    assert.equal(attempts.filter(({ status }) => status === "fulfilled").length, 1);
    assert.equal(attempts.filter(({ status }) => status === "rejected").length, 1);
    assert.equal(await prisma.booking.count({ where: { technicianId, scheduledAt } }), 1);

    await prisma.service.update({ where: { id: serviceId }, data: { duration: null } });
    await assert.rejects(
      bookingService.createBookingIntoDB(users[0]!.id, {
        technicianId,
        serviceId,
        date: scheduledAt.toISOString(),
      }),
      { statusCode: 409, message: /duration has not been configured/i },
    );
  } finally {
    if (userIds.length) {
      await prisma.booking.deleteMany({
        where: { OR: [{ customerId: { in: userIds } }, ...(technicianId ? [{ technicianId }] : [])] },
      });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    }
    if (serviceId) await prisma.service.deleteMany({ where: { id: serviceId } });
    if (categoryId) await prisma.serviceCategory.deleteMany({ where: { id: categoryId } });
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
});
