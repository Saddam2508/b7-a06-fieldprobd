import { Stripe } from "stripe";
import { PaymentStatus, Role } from "../../../generated/prisma/enums";
import config from "../../config";
import { prisma } from "../../lib/prisma";
import { stripe } from "../../lib/stripe";
import { deliverPaymentVoucher } from "./payment-voucher-delivery.service";
import { writeAuditLog } from "../admin/auditLog.service";

// --------------------------------------------------
// Helper: Prisma unique error
// --------------------------------------------------

const isPrismaUniqueError = (error: unknown): boolean => {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
};

// --------------------------------------------------
// Helper: Stripe Session validation
// --------------------------------------------------

type StripePaymentValidation = {
  id: string;
  bookingId: string | null;
  stripeSessionId: string | null;
  stripeCustomerId: string | null;
  amount: unknown;
  currency: string;
};

const validateStripeSession = (
  session: Stripe.Checkout.Session,
  payment: StripePaymentValidation,
): void => {
  if (session.mode !== "payment") {
    throw new Error("Invalid Stripe Checkout Session mode");
  }

  if (session.id !== payment.stripeSessionId) {
    throw new Error("Stripe Checkout Session ID mismatch");
  }

  const expectedAmount = Math.round(Number(payment.amount) * 100);

  if (session.amount_total !== expectedAmount) {
    throw new Error("Stripe payment amount mismatch");
  }

  if (session.currency?.toLowerCase() !== payment.currency.toLowerCase()) {
    throw new Error("Stripe payment currency mismatch");
  }

  const sessionCustomerId =
    typeof session.customer === "string"
      ? session.customer
      : session.customer?.id;

  if (
    payment.stripeCustomerId &&
    sessionCustomerId !== payment.stripeCustomerId
  ) {
    throw new Error("Stripe customer mismatch");
  }
};

// --------------------------------------------------
// Shared Select
// --------------------------------------------------

const paymentValidationSelect = {
  id: true,
  bookingId: true,
  stripeSessionId: true,
  stripeCustomerId: true,
  amount: true,
  currency: true,
  status: true,
} as const;

// --------------------------------------------------
// Helper: Voucher delivery after payment
// --------------------------------------------------

const processVoucherDelivery = async (paymentId: string) => {
  try {
    const result = await deliverPaymentVoucher({ paymentId });

    console.log("VOUCHER_DELIVERY_RESULT:", {
      paymentId,
      ...result,
    });

    return result;
  } catch (error) {
    // Voucher failure must not reverse a successful payment.
    console.error("VOUCHER_DELIVERY_ERROR:", {
      paymentId,
      error: error instanceof Error ? error.message : error,
    });

    return {
      sent: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
};

// --------------------------------------------------
// Helper: Recover voucher delivery for a Stripe Session
// --------------------------------------------------

const recoverVoucherDelivery = async (
  session: Stripe.Checkout.Session,
) => {
  const paymentId = session.metadata?.paymentId;
  const bookingId = session.metadata?.bookingId;
  const userId = session.metadata?.userId;

  if (!paymentId || !bookingId || !userId) {
    return;
  }

  const payment = await prisma.payment.findFirst({
    where: {
      id: paymentId,
      bookingId,
      userId,
      stripeSessionId: session.id,
      status: PaymentStatus.PAID,
    },
    select: {
      id: true,
    },
  });

  if (payment) {
    await processVoucherDelivery(payment.id);
  }
};

// --------------------------------------------------
// 1. Handle Stripe Webhook
// --------------------------------------------------

const handleWebhook = async (payload: Buffer, signature: string) => {
  if (!signature) {
    throw Object.assign(new Error("Invalid Stripe webhook signature"), { statusCode: 400 });
  }

  if (!Buffer.isBuffer(payload)) {
    throw new Error("Webhook payload must be a raw Buffer");
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(
      payload,
      signature,
      config.stripe_webhook_secret,
    );
  } catch (error) {
    console.warn("WEBHOOK_SIGNATURE_REJECTED");
    throw Object.assign(new Error("Invalid Stripe webhook signature"), { statusCode: 400 });
  }

  console.log("STRIPE_WEBHOOK_RECEIVED:", {
    eventId: event.id,
    eventType: event.type,
    livemode: event.livemode,
  });

  let paymentIdForDelivery: string | null = null;
  let successfulSession: Stripe.Checkout.Session | null = null;

  try {
    await prisma.$transaction(async (tx) => {
      await tx.paymentWebhookEvent.create({
        data: {
          eventId: event.id,
          eventType: event.type,
        },
      });

      switch (event.type) {
        case "checkout.session.completed":
        case "checkout.session.async_payment_succeeded": {
          const session = event.data.object as Stripe.Checkout.Session;

          const paymentId = session.metadata?.paymentId;
          const bookingId = session.metadata?.bookingId;
          const userId = session.metadata?.userId;

          if (!paymentId || !bookingId || !userId) {
            throw new Error(
              `Invalid Stripe Session metadata: ${session.id}`,
            );
          }

          if (session.payment_status !== "paid") {
            console.warn("STRIPE_SESSION_NOT_PAID:", {
              sessionId: session.id,
              paymentStatus: session.payment_status,
            });
            break;
          }

          const payment = await tx.payment.findFirst({
            where: {
              id: paymentId,
              bookingId,
              userId,
              stripeSessionId: session.id,
            },
            select: paymentValidationSelect,
          });

          if (!payment) {
            throw new Error(
              `Payment record not found for Stripe Session: ${session.id}`,
            );
          }

          validateStripeSession(session, payment);

          const transactionId =
            typeof session.payment_intent === "string"
              ? session.payment_intent
              : session.payment_intent?.id;

          if (!transactionId) {
            throw new Error("Stripe transaction ID not found");
          }

          if (payment.status === PaymentStatus.PAID) {
            // Already paid: still attempt voucher delivery after transaction.
            paymentIdForDelivery = payment.id;
            successfulSession = session;
            break;
          }

          if (payment.status !== PaymentStatus.PENDING) {
            throw new Error(
              `Payment is not in PENDING status. Current status: ${payment.status}`,
            );
          }

          await tx.payment.update({
            where: { id: payment.id },
            data: {
              status: PaymentStatus.PAID,
              transactionId,
              paidAt: new Date(),
            },
          });
          await writeAuditLog(tx, {
            action: "STATUS_CHANGE",
            entity: "Payment",
            targetId: payment.id,
            metadata: { from: PaymentStatus.PENDING, to: PaymentStatus.PAID, bookingId },
          });

          paymentIdForDelivery = payment.id;
          successfulSession = session;

          console.log("PAYMENT_MARKED_AS_PAID:", {
            paymentId: payment.id,
            bookingId: payment.bookingId,
            userId,
            transactionId,
          });

          break;
        }

        case "checkout.session.async_payment_failed":
        case "checkout.session.expired": {
          const session = event.data.object as Stripe.Checkout.Session;

          const paymentId = session.metadata?.paymentId;
          const bookingId = session.metadata?.bookingId;
          const userId = session.metadata?.userId;

          if (!paymentId || !bookingId || !userId) {
            console.warn("FAILED_SESSION_METADATA_MISSING:", {
              sessionId: session.id,
            });
            break;
          }

          const result = await tx.payment.updateMany({
            where: {
              id: paymentId,
              bookingId,
              userId,
              stripeSessionId: session.id,
              status: PaymentStatus.PENDING,
            },
            data: {
              status: PaymentStatus.FAILED,
            },
          });

          if (result.count > 0) {
            await writeAuditLog(tx, {
              action: "STATUS_CHANGE",
              entity: "Payment",
              targetId: paymentId,
              metadata: { to: PaymentStatus.FAILED, bookingId },
            });
          }

          console.log("PAYMENT_MARKED_AS_FAILED:", {
            paymentId,
            sessionId: session.id,
            updatedCount: result.count,
          });

          break;
        }

        default:
          break;
      }
    });

    console.log("WEBHOOK_PROCESSING_SUCCESS:", {
      eventId: event.id,
      eventType: event.type,
    });
  } catch (error) {
    console.error("WEBHOOK_PROCESSING_ERROR:", {
      eventId: event.id,
      eventType: event.type,
      error: error instanceof Error ? error.message : error,
    });

    if (isPrismaUniqueError(error)) {
      const existingEvent = await prisma.paymentWebhookEvent.findUnique({
        where: { eventId: event.id },
        select: { id: true },
      });

      if (existingEvent) {
        console.log("DUPLICATE_WEBHOOK_EVENT:", event.id);

        // A previous attempt may have saved PAID but failed before delivery.
        if (
          event.type === "checkout.session.completed" ||
          event.type === "checkout.session.async_payment_succeeded"
        ) {
          const session = event.data.object as Stripe.Checkout.Session;

          if (session.payment_status === "paid") {
            await recoverVoucherDelivery(session);
          }
        }

        return {
          received: true,
          duplicate: true,
        };
      }
    }

    throw error;
  }

  // IMPORTANT: Delivery happens only after the payment transaction commits.
  if (paymentIdForDelivery && successfulSession) {
    await processVoucherDelivery(paymentIdForDelivery);
  }

  return {
    received: true,
    voucherDeliveryAttempted: Boolean(paymentIdForDelivery),
  };
};

// --------------------------------------------------
// 2. Get All Payments (Role Based)
// --------------------------------------------------

const getAllPaymentsFromDB = async (userId: string, role: Role, page = 1, limit = 20) => {
  const where =
    role === Role.ADMIN
      ? {}
      : role === Role.TECHNICIAN
        ? {
            booking: {
              is: {
                technician: {
                  is: { userId },
                },
              },
            },
          }
        : {
            OR: [
              { userId },
              {
                booking: {
                  is: { customerId: userId },
                },
              },
            ],
          };

  const [payments, total] = await Promise.all([prisma.payment.findMany({
    where,
    skip: (page - 1) * limit,
    take: limit,
    orderBy: { createdAt: "desc" },
    omit: { stripeCustomerId: true, stripeSessionId: true, stripeSubscriptionId: true },
    include: {
      booking: {
        include: {
          service: true,
          technician: true,
        },
      },
    },
  }), prisma.payment.count({ where })]);
  return { payments, page, limit, total, totalPages: Math.ceil(total / limit) };
};

// --------------------------------------------------
// 3. Get Single Payment
// --------------------------------------------------

const getSinglePaymentFromDB = async (
  id: string,
  userId: string,
  role: Role,
) => {
  const where =
    role === Role.ADMIN
      ? { id }
      : role === Role.TECHNICIAN
        ? {
            id,
            booking: {
              is: {
                technician: {
                  is: { userId },
                },
              },
            },
          }
        : {
            id,
            OR: [
              { userId },
              {
                booking: {
                  is: { customerId: userId },
                },
              },
            ],
          };

  const payment = await prisma.payment.findFirst({
    where,
    omit: {
      stripeCustomerId: true,
      stripeSessionId: true,
      stripeSubscriptionId: true,
    },
    include: {
      booking: {
        include: {
          service: true,
          technician: true,
        },
      },
    },
  });

  if (!payment) {
    throw new Error("Payment not found or access denied");
  }

  return payment;
};

// --------------------------------------------------
// 4. Get Payment By Booking
// --------------------------------------------------

const getPaymentByBookingFromDB = async (
  bookingId: string,
  userId: string,
  role: Role,
) => {
  const where =
    role === Role.ADMIN
      ? { bookingId }
      : role === Role.TECHNICIAN
        ? {
            bookingId,
            booking: {
              is: {
                technician: {
                  is: { userId },
                },
              },
            },
          }
        : {
            bookingId,
            booking: {
              is: { customerId: userId },
            },
          };

  const payment = await prisma.payment.findFirst({
    where,
    omit: {
      stripeCustomerId: true,
      stripeSessionId: true,
      stripeSubscriptionId: true,
    },
    include: {
      booking: {
        include: {
          service: true,
          technician: true,
        },
      },
    },
  });

  if (!payment) {
    throw new Error("Payment not found or access denied");
  }

  return payment;
};

// --------------------------------------------------
// 5. Create Booking Checkout Session
// --------------------------------------------------

const createBookingCheckoutSession = async (
  bookingId: string,
  userId: string,
) => {
  // Read booking and customer information.
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      customer: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      service: true,
      payment: true,
    },
  });

  if (!booking) {
    throw new Error("Booking not found");
  }

  if (booking.customerId !== userId) {
    throw new Error("You are not authorized to pay for this booking");
  }

  if (booking.status !== "COMPLETED") {
    throw new Error("Payment is only available after service completion");
  }

  if (booking.payment?.status === PaymentStatus.PAID) {
    throw new Error("This booking has already been paid");
  }

  if (booking.payment?.status === PaymentStatus.PENDING) {
    throw new Error("A payment is already pending for this booking");
  }

  const amount = Number(booking.service.price);
  const amountInPaisa = Math.round(amount * 100);

  if (!Number.isFinite(amountInPaisa) || amountInPaisa <= 0) {
    throw new Error("Invalid booking service price");
  }

  const user = booking.customer;

  // Reuse an existing Stripe customer if available.
  const existingStripeCustomer = await prisma.payment.findFirst({
    where: {
      userId,
      stripeCustomerId: { not: null },
    },
    select: {
      stripeCustomerId: true,
    },
  });

  let customerId = existingStripeCustomer?.stripeCustomerId ?? null;

  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email,
      name: user.name,
      metadata: { userId },
    });

    customerId = customer.id;
  }

  /*
   * Claim the booking payment record atomically.
   * Serializable isolation helps prevent concurrent checkout creation.
   */
  const payment = await prisma.$transaction(
    async (tx) => {
      const currentBooking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: { payment: true },
      });

      if (!currentBooking) {
        throw new Error("Booking not found");
      }

      if (currentBooking.customerId !== userId) {
        throw new Error("You are not authorized to pay for this booking");
      }

      if (currentBooking.status !== "COMPLETED") {
        throw new Error("Payment is only available after service completion");
      }

      if (currentBooking.payment?.status === PaymentStatus.PAID) {
        throw new Error("This booking has already been paid");
      }

      if (currentBooking.payment?.status === PaymentStatus.PENDING) {
        throw new Error("A payment is already pending for this booking");
      }

      if (currentBooking.payment) {
        return tx.payment.update({
          where: { id: currentBooking.payment.id },
          data: {
            amount,
            currency: "bdt",
            stripeCustomerId: customerId,
            method: "STRIPE",
            status: PaymentStatus.PENDING,
            transactionId: null,
            stripeSessionId: null,
            paidAt: null,
          },
        });
      }

      return tx.payment.create({
        data: {
          bookingId,
          userId,
          amount,
          currency: "bdt",
          stripeCustomerId: customerId,
          method: "STRIPE",
          status: PaymentStatus.PENDING,
        },
      });
    },
    {
      isolationLevel: "Serializable",
    },
  );

  const metadata = {
    paymentId: payment.id,
    bookingId: booking.id,
    userId,
  };

  let session: Stripe.Checkout.Session | null = null;

  try {
    session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: "payment",

      line_items: [
        {
          price_data: {
            currency: "bdt",
            product_data: {
              name: booking.service.title,
              ...(booking.service.description
                ? { description: booking.service.description }
                : {}),
            },
            unit_amount: amountInPaisa,
          },
          quantity: 1,
        },
      ],

      payment_method_types: ["card"],

      success_url: `${config.app_url}/dashboard/customer/payments/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.app_url}/dashboard/customer/payments/cancel`,

      metadata,

      payment_intent_data: {
        metadata,
      },
    });

    if (!session.url) {
      throw new Error("Unable to create Stripe Checkout URL");
    }

    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        stripeSessionId: session.id,
      },
    });

    return {
      paymentUrl: session.url,
      sessionId: session.id,
    };
  } catch (error) {
    console.error("CHECKOUT_SESSION_ERROR:", error);

    if (session) {
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch (expireError) {
        console.error("STRIPE_SESSION_EXPIRE_ERROR:", expireError);
      }
    }

    try {
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.FAILED,
          stripeSessionId: null,
        },
      });
    } catch (databaseError) {
      console.error("PAYMENT_FAILURE_UPDATE_ERROR:", databaseError);
    }

    throw error;
  }
};

// --------------------------------------------------
// 6. Verify Booking Checkout Session
// --------------------------------------------------

const verifyBookingCheckoutSession = async (
  sessionId: string,
  userId: string,
) => {
  if (!sessionId) {
    throw new Error("Stripe Session ID is required");
  }

  const session = await stripe.checkout.sessions.retrieve(sessionId);

  const paymentId = session.metadata?.paymentId;
  const bookingId = session.metadata?.bookingId;
  const sessionUserId = session.metadata?.userId;

  if (!paymentId || !bookingId || !sessionUserId) {
    throw new Error("Invalid Stripe Checkout Session metadata");
  }

  if (sessionUserId !== userId) {
    throw new Error("You are not authorized to verify this payment");
  }

  const payment = await prisma.payment.findFirst({
    where: {
      id: paymentId,
      bookingId,
      userId,
      stripeSessionId: session.id,
    },
    select: paymentValidationSelect,
  });

  if (!payment) {
    throw new Error("Payment record not found or Session mismatch");
  }

  validateStripeSession(session, payment);

  if (session.payment_status !== "paid") {
    return {
      verified: false,
      status: payment.status,
      state: payment.status === PaymentStatus.FAILED ? "FAILED" : payment.status === PaymentStatus.CANCELLED ? "CANCELLED" : "PENDING",
      message: "Stripe payment has not been completed yet.",
    };
  }

  if (payment.status !== PaymentStatus.PAID) {
    return {
      verified: false,
      status: payment.status,
      state: "PENDING",
      message: "Payment is awaiting webhook confirmation.",
    };
  }

  return {
    verified: true,
    state: "PAID",
    bookingId: payment.bookingId,
    paymentId: payment.id,
    status: payment.status,
  };
};

const cancelBookingCheckoutSession = async (sessionId: string, userId: string) => {
  if (!sessionId) throw Object.assign(new Error("Stripe Session ID is required"), { statusCode: 400 });
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const paymentId = session.metadata?.paymentId;
  const bookingId = session.metadata?.bookingId;
  if (!paymentId || !bookingId || session.metadata?.userId !== userId) {
    throw Object.assign(new Error("Checkout session does not belong to this customer"), { statusCode: 403 });
  }
  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, bookingId, userId, stripeSessionId: session.id },
    select: paymentValidationSelect,
  });
  if (!payment) throw Object.assign(new Error("Payment record or session mismatch"), { statusCode: 404 });
  validateStripeSession(session, payment);
  if (session.payment_status === "paid") {
    const paid = payment.status === PaymentStatus.PAID;
    return { cancelled: false, verified: paid, status: payment.status, state: paid ? "PAID" as const : "PENDING" as const, message: paid ? "Payment is confirmed" : "Payment succeeded and is awaiting webhook confirmation" };
  }
  if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
  else if (session.status !== "expired") {
    throw Object.assign(new Error("Checkout session cannot be cancelled in its current state"), { statusCode: 409 });
  }
  const changed = await prisma.payment.updateMany({
    where: { id: payment.id, bookingId, userId, stripeSessionId: session.id, status: PaymentStatus.PENDING },
    data: { status: PaymentStatus.CANCELLED },
  });
  const current = changed.count
    ? { status: PaymentStatus.CANCELLED }
    : await prisma.payment.findUnique({ where: { id: payment.id }, select: { status: true } });
  if (!current) throw Object.assign(new Error("Payment record not found"), { statusCode: 404 });
  return {
    cancelled: current.status === PaymentStatus.CANCELLED,
    verified: current.status === PaymentStatus.PAID,
    status: current.status,
    state: current.status,
    message: current.status === PaymentStatus.PAID ? "Payment is confirmed" : current.status === PaymentStatus.CANCELLED ? "Checkout was cancelled safely; you can retry" : "Payment status is being confirmed",
  };
};

// --------------------------------------------------
// Export Payment Service
// --------------------------------------------------

export const paymentService = {
  handleWebhook,
  getAllPaymentsFromDB,
  getSinglePaymentFromDB,
  getPaymentByBookingFromDB,
  createBookingCheckoutSession,
  verifyBookingCheckoutSession,
  cancelBookingCheckoutSession,
};
