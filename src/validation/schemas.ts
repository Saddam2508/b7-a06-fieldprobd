import { z } from "zod";
import { ActiveStatus, BookingStatus, Role } from "../../generated/prisma/enums";

const email = z.string().trim().email().max(254);
const isoTimestamp = z.string().refine(
  (value) => /T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && !Number.isNaN(Date.parse(value)),
  "Must be a valid ISO timestamp with timezone",
);

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email,
  password: z.string().min(8).max(128),
  profilePhoto: z.string().url().optional(),
  role: z.enum(["CUSTOMER", "TECHNICIAN"]).optional(),
});
export const userProfileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: email.optional(),
  profilePhoto: z.string().url().nullable().optional(),
  bio: z.string().max(5000).nullable().optional(),
}).refine((value) => Object.keys(value).length > 0);

export const loginSchema = z.object({ email, password: z.string().min(1).max(128) });
export const googleIdTokenSchema = z.object({
  idToken: z.string().min(1).max(8192),
});
export const emailOtpSchema = z.object({ email, otp: z.string().regex(/^\d{6}$/) });
export const emailSchema = z.object({ email });
export const resetPasswordSchema = z.object({
  email,
  otp: z.string().regex(/^\d{6}$/),
  newPassword: z.string().min(8).max(128),
  confirmPassword: z.string().min(8).max(128),
});

export const serviceCreateSchema = z.object({
  categoryId: z.string().min(1),
  title: z.string().trim().min(1).max(255),
  description: z.string().max(5000).nullable().optional(),
  price: z.number().positive().finite(),
  duration: z.number().int().min(1).max(1440),
});
export const serviceUpdateSchema = serviceCreateSchema.partial().refine((value) => Object.keys(value).length > 0);

export const createBookingSchema = z.object({
  technicianId: z.string().min(1),
  serviceId: z.string().min(1),
  date: isoTimestamp,
});
export const updateBookingSchema = z.object({ scheduledAt: isoTimestamp });
export const bookingStatusSchema = z.object({ status: z.nativeEnum(BookingStatus) });

export const availabilitySchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
});
export const availabilityUpdateSchema = availabilitySchema.partial().refine((value) => Object.keys(value).length > 0);
export const availabilityListSchema = z.array(availabilitySchema).max(70);
export const technicianAvailabilityBodySchema = z.object({ availability: availabilityListSchema });
export const idParamsSchema = z.object({ id: z.string().min(1) });
export const technicianIdParamsSchema = z.object({ technicianId: z.string().min(1) });
export const serviceFiltersSchema = z.object({
  type: z.string().trim().max(255).optional(),
  location: z.string().trim().max(255).optional(),
  rating: z.coerce.number().min(0).max(5).optional(),
  search: z.string().trim().max(255).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  sortBy: z.enum(["createdAt", "price", "rating"]).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export const technicianListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(255).optional(),
  location: z.string().trim().max(255).optional(),
  rating: z.coerce.number().min(0).max(5).optional(),
  sortBy: z.enum(["createdAt", "avgRating", "hourlyRate"]).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});
export const availabilitySlotsQuerySchema = z.object({
  serviceId: z.string().min(1),
  from: isoTimestamp.optional(),
  to: isoTimestamp.optional(),
});
export const adminUserQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(255).optional(),
  role: z.nativeEnum(Role).optional(),
  activeStatus: z.nativeEnum(ActiveStatus).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});
export const adminBookingQuerySchema = paginationQuerySchema.extend({
  status: z.nativeEnum(BookingStatus).optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});
export const reviewListQuerySchema = paginationQuerySchema.extend({ technicianId: z.string().min(1).optional() });
export const userStatusSchema = z.object({ activeStatus: z.nativeEnum(ActiveStatus) });
export const paymentSessionQuerySchema = z.object({ session_id: z.string().min(1) });
export const categorySchema = z.object({ name: z.string().trim().min(1).max(255), description: z.string().max(5000).nullable().optional() });
export const categoryUpdateSchema = categorySchema.partial().refine((value) => Object.keys(value).length > 0);
export const profileSchema = z.object({ profilePhoto: z.string().url().nullable().optional(), bio: z.string().max(5000).nullable().optional() }).refine((value) => Object.keys(value).length > 0);
export const reviewCreateSchema = z.object({
  bookingId: z.string().min(1), technicianId: z.string().min(1),
  rating: z.number().int().min(1).max(5), comment: z.string().max(5000).optional(),
});
export const reviewUpdateSchema = z.object({
  rating: z.number().int().min(1).max(5).optional(), comment: z.string().max(5000).optional(),
}).refine((value) => Object.keys(value).length > 0);
export const technicianApplicationSchema = z.object({
  credentialType: z.string().trim().min(2).max(120),
  credentialNumber: z.string().trim().max(255).optional(),
  issuingAuthority: z.string().trim().max(255).optional(),
  notes: z.string().trim().max(5000).optional(),
  documentIds: z.array(z.string().min(1)).min(1).max(10),
});
export const technicianApplicationQuerySchema = paginationQuerySchema.extend({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
});
export const technicianApplicationDecisionSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("APPROVED") }),
  z.object({ status: z.literal("REJECTED"), rejectionReason: z.string().trim().min(1).max(5000) }),
]);
const technicianAvailability = z.array(z.object({
  id: z.string().optional(), dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
})).max(70);
export const technicianProfileSchema = z.object({
  bio: z.string().max(5000).nullable().optional(),
  skills: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  experience: z.number().int().min(0).max(80).optional(),
  hourlyRate: z.number().min(0).finite().optional(),
  location: z.string().max(255).nullable().optional(),
  availability: technicianAvailability.optional(),
}).refine((value) => Object.keys(value).length > 0);
export const technicianCreateSchema = z.object({
  bio: z.string().max(5000).nullable().optional(),
  skills: z.array(z.string().trim().min(1).max(100)).max(100),
  experience: z.number().int().min(0).max(80).optional(),
  hourlyRate: z.number().min(0).finite(),
  location: z.string().max(255).nullable().optional(),
  availability: technicianAvailability.optional(),
});
