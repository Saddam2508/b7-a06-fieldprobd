import express, { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { auth } from "../../middlewares/auth";
import { validateRequest } from "../../middlewares/validateRequest";
import { idParamsSchema, technicianApplicationDecisionSchema, technicianApplicationQuerySchema, technicianApplicationSchema } from "../../validation/schemas";
import { technicianApplicationController } from "./technicianApplication.controller";

const router = Router();

router.post("/technician-panel/application/documents", auth(Role.TECHNICIAN), express.raw({ type: () => true, limit: "5mb" }), technicianApplicationController.uploadDocument);
router.get("/technician-panel/application", auth(Role.TECHNICIAN), technicianApplicationController.getMyApplication);
router.post("/technician-panel/application", auth(Role.TECHNICIAN), validateRequest({ body: technicianApplicationSchema }), technicianApplicationController.submitApplication);

router.get("/admin/technician-applications", auth(Role.ADMIN), validateRequest({ query: technicianApplicationQuerySchema }), technicianApplicationController.listApplications);
router.get("/admin/technician-applications/:id/documents/:documentId", auth(Role.ADMIN), validateRequest({ params: idParamsSchema.extend({ documentId: idParamsSchema.shape.id }) }), technicianApplicationController.downloadDocument);
router.get("/admin/technician-applications/:id", auth(Role.ADMIN), validateRequest({ params: idParamsSchema }), technicianApplicationController.getApplication);
router.patch("/admin/technician-applications/:id/decision", auth(Role.ADMIN), validateRequest({ params: idParamsSchema, body: technicianApplicationDecisionSchema }), technicianApplicationController.reviewApplication);

export const technicianApplicationRoutes = router;
