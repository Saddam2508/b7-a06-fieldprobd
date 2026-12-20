import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { technicianController } from "./technician.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { availabilitySlotsQuerySchema, idParamsSchema, technicianCreateSchema, technicianListQuerySchema, technicianProfileSchema } from "../../validation/schemas";

const router = Router();

router.post(
  "/",
  auth(Role.TECHNICIAN),
  validateRequest({ body: technicianCreateSchema }),
  technicianController.createTechnicianProfile,
);

router.get("/", validateRequest({ query: technicianListQuerySchema }), technicianController.getAllTechnicianProfiles);

router.get(
  "/dashboard/stats",
  auth(Role.TECHNICIAN),
  technicianController.getTechnicianDashboardStats,
);
router.get("/:id/availability/slots", validateRequest({ params: idParamsSchema, query: availabilitySlotsQuerySchema }), technicianController.getAvailableSlots);
router.get("/:id", validateRequest({ params: idParamsSchema }), technicianController.getSingleTechnicianProfile);

router.patch(
  "/:id",
  auth(Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema, body: technicianProfileSchema }),
  technicianController.updateTechnicianProfile,
);

router.delete(
  "/:id",
  auth(Role.TECHNICIAN, Role.ADMIN),
  validateRequest({ params: idParamsSchema }),
  technicianController.deleteTechnicianProfile,
);

export const technicianRoutes = router;
