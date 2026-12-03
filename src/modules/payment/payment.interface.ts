import { Role } from "../../../generated/prisma/enums";

export type TCreateBookingCheckout = {
  bookingId: string;
};

export type TCreateBookingPayment = {
  bookingId: string;
  userId: string;
};

export type TPaymentOwnership = {
  userId: string;
  role: Role;
};

export type TStripeWebhookResult = {
  received: boolean;
};
