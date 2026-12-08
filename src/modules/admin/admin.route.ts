import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { adminController } from "./admin.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { adminBookingQuerySchema, adminUserQuerySchema, categorySchema, idParamsSchema, paginationQuerySchema, userStatusSchema } from "../../validation/schemas";

const router = Router();

router.get("/users", auth(Role.ADMIN), validateRequest({ query: adminUserQuerySchema }), adminController.getAllUsers);

router.patch("/users/:id", auth(Role.ADMIN), validateRequest({ params: idParamsSchema, body: userStatusSchema }), adminController.updateUserStatus);

router.get("/bookings", auth(Role.ADMIN), validateRequest({ query: adminBookingQuerySchema }), adminController.getAllBookings);
router.get("/dashboard/stats", auth(Role.ADMIN), adminController.getDashboardStats);
router.get("/audit-logs", auth(Role.ADMIN), validateRequest({ query: paginationQuerySchema }), adminController.getAuditLogEntries);

router.get("/categories", auth(Role.ADMIN), validateRequest({ query: paginationQuerySchema }), adminController.getAllCategories);

router.post("/categories", auth(Role.ADMIN), validateRequest({ body: categorySchema }), adminController.createCategory);

export const adminRoutes = router;
