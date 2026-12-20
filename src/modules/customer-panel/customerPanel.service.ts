import { BookingStatus, PaymentStatus } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";

const getCustomerDashboardStats = async (userId: string) => {
  const now = new Date();
  const [totalBookings, pendingBookings, upcomingBookings, completedBookings, spending] =
    await Promise.all([
      prisma.booking.count({ where: { customerId: userId } }),
      prisma.booking.count({
        where: { customerId: userId, status: BookingStatus.PENDING },
      }),
      prisma.booking.count({
        where: {
          customerId: userId,
          status: BookingStatus.ACCEPTED,
          scheduledAt: { gte: now },
        },
      }),
      prisma.booking.count({
        where: { customerId: userId, status: BookingStatus.COMPLETED },
      }),
      prisma.payment.aggregate({
        where: { userId, status: PaymentStatus.PAID },
        _sum: { amount: true },
      }),
    ]);

  return {
    totalBookings,
    pendingBookings,
    upcomingBookings,
    completedBookings,
    totalSpent: Number(spending._sum.amount ?? 0),
  };
};

export const customerPanelService = { getCustomerDashboardStats };
