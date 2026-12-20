import type { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { TechnicianApplicationStatus } from "../../../generated/prisma/enums";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { getPagination } from "../../utils/pagination";
import { technicianApplicationService } from "./technicianApplication.service";

const uploadDocument = catchAsync(async (req: Request, res: Response) => {
  const file = req.body;
  if (!Buffer.isBuffer(file) || file.length === 0 || file.length > 5 * 1024 * 1024) {
    throw Object.assign(new Error("Upload a credential document smaller than 5 MB"), { statusCode: 400 });
  }
  const mediaType = String(req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  const isPdf = mediaType === "application/pdf" && file.subarray(0, 5).toString() === "%PDF-";
  const isJpeg = mediaType === "image/jpeg" && file.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  const isPng = mediaType === "image/png" && file.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (!isPdf && !isJpeg && !isPng) {
    throw Object.assign(new Error("Only valid PDF, JPEG, and PNG files are accepted"), { statusCode: 400 });
  }
  const rawName = req.headers["x-file-name"];
  const fileName = typeof rawName === "string" ? rawName : "credential";
  const document = await technicianApplicationService.storeDocument(req.user!.id, fileName, mediaType!, file);
  sendResponse(res, { success: true, statusCode: httpStatus.CREATED, message: "Credential document uploaded privately", data: { document } });
});

const getMyApplication = catchAsync(async (req: Request, res: Response) => {
  const application = await technicianApplicationService.getMyApplication(req.user!.id);
  sendResponse(res, { success: true, statusCode: httpStatus.OK, message: "Application status fetched", data: { application } });
});

const submitApplication = catchAsync(async (req: Request, res: Response) => {
  const application = await technicianApplicationService.submitApplication(req.user!.id, req.body);
  sendResponse(res, { success: true, statusCode: httpStatus.CREATED, message: "Technician application submitted for review", data: { application } });
});

const listApplications = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = getPagination(req);
  const status = typeof req.query.status === "string" ? req.query.status as TechnicianApplicationStatus : undefined;
  const result = await technicianApplicationService.listApplications(page, limit, status);
  sendResponse(res, { success: true, statusCode: httpStatus.OK, message: "Technician applications fetched", data: result });
});

const getApplication = catchAsync(async (req: Request, res: Response) => {
  const application = await technicianApplicationService.getApplication(req.params.id as string);
  sendResponse(res, { success: true, statusCode: httpStatus.OK, message: "Technician application fetched", data: { application } });
});

const reviewApplication = catchAsync(async (req: Request, res: Response) => {
  const application = await technicianApplicationService.reviewApplication(req.params.id as string, req.user!.id, req.body);
  sendResponse(res, { success: true, statusCode: httpStatus.OK, message: "Technician application reviewed", data: { application } });
});

const downloadDocument = catchAsync(async (req: Request, res: Response, _next: NextFunction) => {
  const document = await technicianApplicationService.getAuthorizedDocument(req.params.id as string, req.params.documentId as string);
  const fileName = document.fileName.replace(/[\r\n"\\]/g, "_");
  res.setHeader("Content-Type", document.mediaType);
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  res.setHeader("Content-Length", document.content.byteLength);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.status(httpStatus.OK).send(Buffer.from(document.content));
});

export const technicianApplicationController = { uploadDocument, getMyApplication, submitApplication, listApplications, getApplication, reviewApplication, downloadDocument };
