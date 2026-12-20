import { Router } from "express";
import { Role } from "../../../generated/prisma/enums";
import { auth } from "../../middlewares/auth";
import { customerPanelController } from "./customerPanel.controller";

const router = Router();

router.get("/dashboard/stats", auth(Role.CUSTOMER), customerPanelController.getDashboardStats);

export const customerPanelRoutes = router;
