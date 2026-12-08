import { Router } from "express";

import { auth } from "../../middlewares/auth";
import { userController } from "./user.controller";
import { Role } from "../../../generated/prisma/enums";
import { validateRequest } from "../../middlewares/validateRequest";
import { userProfileUpdateSchema } from "../../validation/schemas";

const router = Router();

router.get(
  "/me",
  auth(Role.ADMIN, Role.CUSTOMER, Role.TECHNICIAN),
  userController.getMyProfile,
);

router.put(
  "/my-profile",
  auth(Role.ADMIN, Role.CUSTOMER, Role.TECHNICIAN),
  validateRequest({ body: userProfileUpdateSchema }),
  userController.updateMyProfile,
);

export const userRoutes = router;
