
import { prisma } from "../../lib/prisma";
import { sendPaymentVoucherEmail } from "./payment-email.service";

interface DeliverPaymentVoucherParams {
  paymentId: string;
}

export const deliverPaymentVoucher = async ({
  paymentId,
}: DeliverPaymentVoucherParams) => {
  // 1. Get payment with booking, customer, service and voucher delivery
  const payment = await prisma.payment.findUnique({
    where: {
      id: paymentId,
    },
    include: {
      booking: {
        include: {
          customer: true,
          service: true,
        },
      },
      paymentVoucherDelivery: true,
    },
  });

  if (!payment) {
    throw new Error("Payment not found");
  }

  // 2. Voucher can only be sent after successful payment
  if (payment.status !== "PAID") {
    throw new Error("Voucher can only be sent after successful payment");
  }

  if (!payment.booking) {
    throw new Error("Booking information not found");
  }

  // 3. Prevent duplicate voucher emails
  if (payment.paymentVoucherDelivery?.status === "SENT") {
    return {
      sent: true,
      duplicate: true,
    };
  }

  // 4. Create delivery record if it does not exist
  const delivery = await prisma.paymentVoucherDelivery.upsert({
    where: {
      paymentId,
    },
    create: {
      paymentId,
      status: "PENDING",
    },
    update: {},
  });

  // 5. Claim delivery to prevent concurrent duplicate emails
  const claimed = await prisma.paymentVoucherDelivery.updateMany({
    where: {
      id: delivery.id,
      status: {
        in: ["PENDING", "FAILED"],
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

  // Another process may already be sending the voucher
  if (claimed.count === 0) {
    return {
      sent: false,
      processing: true,
    };
  }

  try {
    // 6. Get customer and service information
    const customer = payment.booking.customer;
    const service = payment.booking.service;

    const transactionId = payment.transactionId;

    if (!transactionId) {
      throw new Error("Payment transaction ID not found");
    }

    if (!customer.email) {
      throw new Error("Customer email not found");
    }

    // 7. Generate PDF and send voucher email
    await sendPaymentVoucherEmail({
      paymentId: payment.id,
      customerName: customer.name,
      customerEmail: customer.email,
      bookingId: payment.bookingId ?? "",
      serviceName: service.title,
      amount: Number(payment.amount),
      currency: payment.currency,
      paymentMethod: payment.method,
      transactionId,
      paidAt: payment.paidAt ?? new Date(),
    });

    // 8. Update delivery status after successful email
    await prisma.paymentVoucherDelivery.update({
      where: {
        id: delivery.id,
      },
      data: {
        status: "SENT",
        sentAt: new Date(),
        lastError: null,
      },
    });

    return {
      sent: true,
      duplicate: false,
    };
  } catch (error) {
    // 9. Record email delivery failure
    const message =
      error instanceof Error
        ? error.message
        : "Unknown voucher email error";

    await prisma.paymentVoucherDelivery.update({
      where: {
        id: delivery.id,
      },
      data: {
        status: "FAILED",
        lastError: message,
      },
    });

    // Payment remains PAID even if voucher email fails
    console.error("Payment voucher email failed:", message);

    return {
      sent: false,
      error: message,
    };
  }
};
