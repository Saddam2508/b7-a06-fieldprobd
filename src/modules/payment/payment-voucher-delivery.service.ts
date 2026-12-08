import { PaymentStatus } from "../../../generated/prisma/enums";
import { prisma } from "../../lib/prisma";
import { sendPaymentVoucherEmail } from "./payment-email.service";

interface DeliverPaymentVoucherParams {
  paymentId: string;
}

const MAX_DELIVERY_ATTEMPTS = 5;
const STALE_PROCESSING_MS = 10 * 60_000;

// --------------------------------------------------
// Deliver Payment Voucher
// --------------------------------------------------

export const deliverPaymentVoucher = async ({
  paymentId,
}: DeliverPaymentVoucherParams) => {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      booking: {
        include: {
          customer: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
          service: true,
        },
      },
      paymentVoucherDelivery: true,
    },
  });

  if (!payment) {
    throw new Error("Payment not found");
  }

  if (payment.status !== PaymentStatus.PAID) {
    throw new Error("Voucher can only be sent after successful payment");
  }

  if (!payment.booking) {
    throw new Error("Booking information not found");
  }

  // Do not send an already delivered voucher again.
  if (payment.paymentVoucherDelivery?.status === "SENT") {
    return {
      sent: true,
      duplicate: true,
    };
  }

  // Create delivery record if it does not exist.
  const delivery = await prisma.paymentVoucherDelivery.upsert({
    where: { paymentId },
    create: {
      paymentId,
      status: "PENDING",
    },
    update: {},
  });

  // Do not exceed the retry limit.
  if (delivery.attempts >= MAX_DELIVERY_ATTEMPTS) {
    return {
      sent: false,
      retryLimitReached: true,
      attempts: delivery.attempts,
    };
  }

  /*
   * Atomically claim the delivery.
   * Only PENDING or FAILED records can be claimed.
   * PROCESSING prevents another concurrent request from sending.
   */
  const claimed = await prisma.paymentVoucherDelivery.updateMany({
    where: {
      id: delivery.id,
      OR: [
        { status: { in: ["PENDING", "FAILED"] } },
        { status: "PROCESSING", updatedAt: { lt: new Date(Date.now() - STALE_PROCESSING_MS) } },
      ],
      attempts: {
        lt: MAX_DELIVERY_ATTEMPTS,
      },
    },
    data: {
      status: "PROCESSING",
      attempts: {
        increment: 1,
      },
      lastError: null,
    },
  });

  if (claimed.count === 0) {
    return {
      sent: false,
      processing: delivery.status === "PROCESSING",
      retryLimitReached: delivery.attempts >= MAX_DELIVERY_ATTEMPTS,
    };
  }

  try {
    const customer = payment.booking.customer;
    const service = payment.booking.service;

    if (!payment.transactionId) {
      throw new Error("Payment transaction ID not found");
    }

    if (!customer.email) {
      throw new Error("Customer email not found");
    }

    await sendPaymentVoucherEmail({
      paymentId: payment.id,
      customerName: customer.name,
      customerEmail: customer.email,
      bookingId: payment.bookingId ?? "",
      serviceName: service.title,
      amount: Number(payment.amount),
      currency: payment.currency,
      paymentMethod: payment.method,
      transactionId: payment.transactionId,
      paidAt: payment.paidAt ?? new Date(),
    });

    await prisma.paymentVoucherDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "SENT",
        sentAt: new Date(),
        lastError: null,
      },
    });

    console.log("PAYMENT_VOUCHER_SENT:", {
      paymentId,
      deliveryId: delivery.id,
    });

    return {
      sent: true,
      duplicate: false,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown voucher email error";

    await prisma.paymentVoucherDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "FAILED",
        lastError: message,
      },
    });

    // Payment remains PAID even when email delivery fails.
    console.error("PAYMENT_VOUCHER_EMAIL_FAILED:", {
      paymentId,
      error: message,
    });

    return {
      sent: false,
      error: message,
    };
  }
};

// --------------------------------------------------
// Retry Failed Voucher Deliveries
// --------------------------------------------------

export const retryFailedPaymentVouchers = async () => {
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS);
  const failedDeliveries = await prisma.paymentVoucherDelivery.findMany({
    where: {
      OR: [
        { status: { in: ["PENDING", "FAILED"] } },
        { status: "PROCESSING", updatedAt: { lt: staleBefore } },
      ],
      attempts: {
        lt: MAX_DELIVERY_ATTEMPTS,
      },
      payment: {
        is: {
          status: PaymentStatus.PAID,
        },
      },
    },
    select: {
      paymentId: true,
    },
    orderBy: {
      updatedAt: "asc",
    },
  });

  const results = [];

  for (const delivery of failedDeliveries) {
    const result = await deliverPaymentVoucher({
      paymentId: delivery.paymentId,
    });

    results.push({
      paymentId: delivery.paymentId,
      ...result,
    });
  }

  return {
    total: failedDeliveries.length,
    results,
  };
};
