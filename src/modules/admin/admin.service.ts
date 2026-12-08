import { prisma } from "../../lib/prisma";
import type { TUpdateUserStatus } from "./admin.interface";
import { writeAuditLog } from "./auditLog.service";
import { withBookingEndAtList } from "../booking/booking.response";

const getAllUsersFromDB = async (args: { page: number; limit: number; search?: string; role?: import("../../../generated/prisma/enums").Role; activeStatus?: import("../../../generated/prisma/enums").ActiveStatus; sortOrder?: "asc" | "desc" }) => {
  const where = {
    ...(args.role && { role: args.role }),
    ...(args.activeStatus && { activeStatus: args.activeStatus }),
    ...(args.search && { OR: [
      { name: { contains: args.search, mode: "insensitive" as const } },
      { email: { contains: args.search, mode: "insensitive" as const } },
    ] }),
  };
  const [users, total] = await Promise.all([prisma.user.findMany({
    where,
    skip: (args.page - 1) * args.limit,
    take: args.limit,
    orderBy: { createdAt: args.sortOrder ?? "desc" },
    omit: { password: true },
    include: { profile: true, technicianProfile: true },
  }), prisma.user.count({ where })]);
  return { users, page: args.page, limit: args.limit, total, totalPages: Math.ceil(total / args.limit) };
};

const updateUserStatusInDB = async (
  id: string,
  payload: TUpdateUserStatus,
  actorId: string,
) => prisma.$transaction(async (tx) => {
  const user = await tx.user.findUnique({ where: { id }, select: { id: true, activeStatus: true } });
  if (!user) throw Object.assign(new Error("User not found"), { statusCode: 404 });
  const updatedUser = await tx.user.update({
    where: { id }, data: { activeStatus: payload.activeStatus }, omit: { password: true },
  });
  await writeAuditLog(tx, {
    actorId,
    action: "STATUS_CHANGE",
    entity: "User",
    targetId: id,
    metadata: { from: user.activeStatus, to: payload.activeStatus },
  });
  return updatedUser;
});

const getAllBookingsFromDB = async (args: { page: number; limit: number; status?: import("../../../generated/prisma/enums").BookingStatus; sortOrder?: "asc" | "desc" }) => {
  const where = args.status ? { status: args.status } : {};
  const [bookings, total] = await Promise.all([prisma.booking.findMany({
    where,
    skip: (args.page - 1) * args.limit,
    take: args.limit,
    orderBy: { createdAt: args.sortOrder ?? "desc" },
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
  }), prisma.booking.count({ where })]);
  return { bookings: withBookingEndAtList(bookings), page: args.page, limit: args.limit, total, totalPages: Math.ceil(total / args.limit) };
};

const getDashboardStats = async () => {
  const [users, technicians, services, bookings, pendingBookings, completedBookings, paidPayments, revenue] = await Promise.all([
    prisma.user.count(),
    prisma.technicianProfile.count(),
    prisma.service.count({ where: { deletedAt: null } }),
    prisma.booking.count(),
    prisma.booking.count({ where: { status: "PENDING" } }),
    prisma.booking.count({ where: { status: "COMPLETED" } }),
    prisma.payment.count({ where: { status: "PAID" } }),
    prisma.payment.aggregate({ where: { status: "PAID" }, _sum: { amount: true } }),
  ]);
  return {
    users, technicians, services, bookings, pendingBookings,
    completedBookings, paidPayments, revenue: Number(revenue._sum.amount ?? 0),
  };
};

export const adminService = {
  getAllUsersFromDB,
  updateUserStatusInDB,
  getAllBookingsFromDB,
  getDashboardStats,
};
