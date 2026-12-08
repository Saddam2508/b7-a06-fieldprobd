import { Router } from "express";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";
import { profileController } from "./profile.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { idParamsSchema, paginationQuerySchema, profileSchema } from "../../validation/schemas";

const router = Router();

router.post("/", auth(), validateRequest({ body: profileSchema }), profileController.createProfile);

router.get("/", auth(Role.ADMIN), validateRequest({ query: paginationQuerySchema }), profileController.getAllProfiles);

router.get("/:id", auth(), validateRequest({ params: idParamsSchema }), profileController.getSingleProfile);

router.patch("/:id", auth(), validateRequest({ params: idParamsSchema, body: profileSchema }), profileController.updateProfile);

router.delete("/:id", auth(Role.ADMIN), validateRequest({ params: idParamsSchema }), profileController.deleteProfile);

export const profileRoutes = router;
