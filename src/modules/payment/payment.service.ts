
import { Stripe } from "stripe";
import { PaymentStatus, Role } from "../../../generated/prisma/enums";
import config from "../../config";
import { prisma } from "../../lib/prisma";
import { stripe } from "../../lib/stripe";

// --------------------------------------------------
// Helper: Error check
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
// Shared Select: Payment validation fields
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
// 1. Handle Stripe Webhook
// --------------------------------------------------

const handleWebhook = async (payload: Buffer, signature: string) => {
  if (!signature) {
    throw new Error("Stripe signature is required");
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(
      payload,
      signature,
      config.stripe_webhook_secret,
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Invalid Stripe webhook signature";

    throw new Error(`Webhook Error: ${message}`);
  }

  try {
 await prisma.$transaction(async (tx) => {
  // Workaround for missing transaction-client delegate typing
  const webhookEventDelegate = (
    tx as unknown as {
      paymentWebhookEvent: typeof prisma.paymentWebhookEvent;
    }
  ).paymentWebhookEvent;

  // Record event for idempotency
  await webhookEventDelegate.create({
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
            throw new Error("Invalid Stripe Session metadata");
          }

          if (session.payment_status !== "paid") {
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
            throw new Error("Payment record not found for Stripe Session");
          }

          validateStripeSession(session, payment);

          if (payment.status === PaymentStatus.PAID) {
            break;
          }

          if (payment.status !== PaymentStatus.PENDING) {
            throw new Error("Payment is not in PENDING status");
          }

          const transactionId =
            typeof session.payment_intent === "string"
              ? session.payment_intent
              : session.payment_intent?.id;

          if (!transactionId) {
            throw new Error("Stripe transaction ID not found");
          }

          await tx.payment.update({
            where: {
              id: payment.id,
            },
            data: {
              status: PaymentStatus.PAID,
              transactionId,
              paidAt: new Date(),
            },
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
            break;
          }

          await tx.payment.updateMany({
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

          break;
        }

        default:
          // Other events are recorded to prevent duplicate processing.
          break;
      }
    });
  } catch (error) {
    // Acknowledge only if this exact event was already recorded.
    if (isPrismaUniqueError(error)) {
      const existingEvent = await prisma.paymentWebhookEvent.findUnique({
        where: {
          eventId: event.id,
        },
        select: {
          id: true,
        },
      });

      if (existingEvent) {
        return {
          received: true,
          duplicate: true,
        };
      }
    }

    throw error;
  }

  return {
    received: true,
  };
};

// --------------------------------------------------
// 2. Get All Payments (Role Based)
// --------------------------------------------------

const getAllPaymentsFromDB = async (userId: string, role: Role) => {
  const where =
    role === Role.ADMIN
      ? {}
      : role === Role.TECHNICIAN
        ? {
            booking: {
              is: {
                technician: {
                  is: {
                    userId,
                  },
                },
              },
            },
          }
        : {
            OR: [
              { userId },
              {
                booking: {
                  is: {
                    customerId: userId,
                  },
                },
              },
            ],
          };

  const payments = await prisma.payment.findMany({
    where,
    include: {
      booking: {
        include: {
          service: true,
          technician: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  return payments;
};

// --------------------------------------------------
// 3. Get Single Payment (Ownership Check)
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
                  is: {
                    userId,
                  },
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
                  is: {
                    customerId: userId,
                  },
                },
              },
            ],
          };

  const payment = await prisma.payment.findFirst({
    where,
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
// 4. Get Payment By Booking (Ownership Check)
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
                  is: {
                    userId,
                  },
                },
              },
            },
          }
        : {
            bookingId,
            booking: {
              is: {
                customerId: userId,
              },
            },
          };

  const payment = await prisma.payment.findFirst({
    where,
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

// const createBookingCheckoutSession = async (
//   bookingId: string,
//   userId: string,
// ) => {
//   const booking = await prisma.booking.findUnique({
//     where: {
//       id: bookingId,
//     },
//     include: {
//       customer: true,
//       service: true,
//       payment: true,
//     },
//   });

//   if (!booking) {
//     throw new Error("Booking not found");
//   }

//   // Verify customer ownership
//   if (booking.customerId !== userId) {
//     throw new Error("You are not authorized to pay for this booking");
//   }

//   // Only completed bookings can be paid
//   if (booking.status !== "COMPLETED") {
//     throw new Error("Payment is only available after service completion");
//   }

//   if (booking.payment?.status === PaymentStatus.PAID) {
//     throw new Error("This booking has already been paid");
//   }

//   if (booking.payment?.status === PaymentStatus.PENDING) {
//     throw new Error("A payment is already pending for this booking");
//   }

//   // Amount comes from database, never from client
//   const amount = Number(booking.service.price);
//   const amountInPaisa = Math.round(amount * 100);

//   if (!Number.isFinite(amountInPaisa) || amountInPaisa <= 0) {
//     throw new Error("Invalid booking service price");
//   }

//   const user = booking.customer;

//   // Reuse existing Stripe Customer
//   const existingStripeCustomer = await prisma.payment.findFirst({
//     where: {
//       userId,
//       stripeCustomerId: {
//         not: "",
//       },
//     },
//     select: {
//       stripeCustomerId: true,
//     },
//   });

//   let customerId = existingStripeCustomer?.stripeCustomerId;

//   // Create Stripe Customer if not exists
//   if (!customerId) {
//     const customer = await stripe.customers.create({
//       email: user.email,
//       name: user.name,
//       metadata: {
//         userId,
//       },
//     });

//     customerId = customer.id;
//   }

//   // Create or reuse Payment Record
//   const payment = booking.payment
//   ? await prisma.payment.update({
//       where: { id: booking.payment.id },
//       data: {
//         amount,
//         currency: "bdt",
//         stripeCustomerId: customerId,
//         method: "STRIPE",
//         status: PaymentStatus.PENDING,
//         transactionId: null,
//         stripeSessionId: null,
//         paidAt: null,
//       },
//     })
//   : await (async () => {
//       console.log("BEFORE_PAYMENT_CREATE:", {
//         bookingId,
//         userId,
//         amount,
//         currency: "bdt",
//         stripeCustomerId: customerId,
//         method: "STRIPE",
//         status: PaymentStatus.PENDING,
//       });

//       return prisma.payment.create({
//         data: {
//           bookingId,
//           userId,
//           amount,
//           currency: "bdt",
//           stripeCustomerId: customerId,
//           method: "STRIPE",
//           status: PaymentStatus.PENDING,
//         },
//       });
//     })();

//   let session: Stripe.Checkout.Session | null = null;



  
//   try {
//     session = await stripe.checkout.sessions.create({
//       customer: customerId,
//       mode: "payment",

//       line_items: [
//         {
//           price_data: {
//             currency: "bdt",
//             product_data: {
//               name: booking.service.title,
//               ...(booking.service.description
//                 ? {
//                     description: booking.service.description,
//                   }
//                 : {}),
//             },
//             unit_amount: amountInPaisa,
//           },
//           quantity: 1,
//         },
//       ],

//       payment_method_types: ["card"],

//       success_url: `${config.app_url}/dashboard/customer/payments/success?session_id={CHECKOUT_SESSION_ID}`,

//       cancel_url: `${config.app_url}/dashboard/customer/payments/cancel`,

//       metadata: {
//         paymentId: payment.id,
//         bookingId,
//         userId,
//       },
//     });

//     if (!session.url) {
//       throw new Error("Unable to create Stripe Checkout URL");
//     }

//     // Save Stripe Session ID in Database
//     await prisma.payment.update({
//       where: {
//         id: payment.id,
//       },
//       data: {
//         stripeSessionId: session.id,
//       },
//     });

//     return {
//       paymentUrl: session.url,
//       sessionId: session.id,
//     };
//   } catch (error) {
//     // Expire Stripe session if database update fails
//     if (session) {
//       try {
//         await stripe.checkout.sessions.expire(session.id);
//       } catch (expireError) {
//         console.error("Unable to expire Stripe Session:", expireError);
//       }
//     }

//     await prisma.payment.update({
//       where: {
//         id: payment.id,
//       },
//       data: {
//         status: PaymentStatus.FAILED,
//         stripeSessionId: null,
//       },
//     });

//     throw error;
//   }
// };


const createBookingCheckoutSession = async (
  bookingId: string,
  userId: string,
) => {
  const booking = await prisma.booking.findUnique({
    where: {
      id: bookingId,
    },
    include: {
      customer: true,
      service: true,
      payment: true,
    },
  });

  if (!booking) {
    throw new Error("Booking not found");
  }

  // Verify customer ownership
  if (booking.customerId !== userId) {
    throw new Error("You are not authorized to pay for this booking");
  }

  // Only completed bookings can be paid
  if (booking.status !== "COMPLETED") {
    throw new Error("Payment is only available after service completion");
  }

  if (booking.payment?.status === PaymentStatus.PAID) {
    throw new Error("This booking has already been paid");
  }

  if (booking.payment?.status === PaymentStatus.PENDING) {
    throw new Error("A payment is already pending for this booking");
  }

  // Amount comes from database, never from client
  const amount = Number(booking.service.price);
  const amountInPaisa = Math.round(amount * 100);

  if (!Number.isFinite(amountInPaisa) || amountInPaisa <= 0) {
    throw new Error("Invalid booking service price");
  }

  const user = booking.customer;

  // Reuse existing Stripe Customer
  const existingStripeCustomer = await prisma.payment.findFirst({
    where: {
      userId,
      stripeCustomerId: {
        not: "",
      },
    },
    select: {
      stripeCustomerId: true,
    },
  });

  let customerId = existingStripeCustomer?.stripeCustomerId;

  // Create Stripe Customer if not exists
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email,
      name: user.name,
      metadata: {
        userId,
      },
    });

    customerId = customer.id;
  }

  // ==========================================
  // TEMPORARY PAYMENT DIAGNOSTIC
  // ==========================================

  return {
    success: true,
    message: "Payment diagnostic successful",

    paymentDiagnostic: {
      bookingId,
      userId,

      amount,
      amountInPaisa,
      currency: "bdt",

      // Customer ID is masked for safety
      stripeCustomerIdExists: Boolean(customerId),
      stripeCustomerIdPrefix: customerId
        ? customerId.substring(0, 7) + "..."
        : null,

      method: "STRIPE",
      status: PaymentStatus.PENDING,

      bookingIdIsNull: bookingId == null,
      userIdIsNull: userId == null,
      amountIsNull: amount == null,
      customerIdIsNull: customerId == null,

      bookingIdType: typeof bookingId,
      userIdType: typeof userId,
      amountType: typeof amount,
      customerIdType: typeof customerId,

      bookingStatus: booking.status,
      bookingPaymentId: booking.payment?.id ?? null,
      existingPaymentStatus: booking.payment?.status ?? null,
    },
  };

  // ==========================================
  // END TEMPORARY PAYMENT DIAGNOSTIC
  // ==========================================

  // Original Payment and Stripe Checkout code
  // Temporarily not executed during diagnostic.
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

  // Retrieve Session directly from Stripe
  const session = await stripe.checkout.sessions.retrieve(sessionId);

  const paymentId = session.metadata?.paymentId;
  const bookingId = session.metadata?.bookingId;
  const sessionUserId = session.metadata?.userId;

  if (!paymentId || !bookingId || !sessionUserId) {
    throw new Error("Invalid Stripe Checkout Session metadata");
  }

  // Verify customer ownership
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

  // Verify amount, currency, customer and session ID
  validateStripeSession(session, payment);

  if (session.payment_status !== "paid") {
    return {
      verified: false,
      message: "Stripe payment has not been completed yet.",
    };
  }

  // Webhook must confirm payment in Database
  if (payment.status !== PaymentStatus.PAID) {
    return {
      verified: false,
      message: "Payment is awaiting webhook confirmation.",
    };
  }

  return {
    verified: true,
    bookingId: payment.bookingId,
    paymentId: payment.id,
    status: payment.status,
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
};
