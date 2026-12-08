import { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { serviceService } from "./service.service";
import { getPagination } from "../../utils/pagination";

const createService = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const userId = req.user?.id as string;
    const payload = req.body;
    const service = await serviceService.createServiceIntoDB(userId, payload);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.CREATED,
      message: "Service created successfully",
      data: { service },
    });
  },
);

const getAllServices = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { type, location, rating, search, sortBy, sortOrder } = req.query;
    const { page, limit } = getPagination(req);

    const result = await serviceService.getAllServicesFromDB({
      ...(typeof type === "string" && { type }),
      ...(typeof location === "string" && { location }),
      ...((typeof rating === "number" || typeof rating === "string") &&
        !Number.isNaN(Number(rating)) && {
          minRating: Number(rating),
        }),
      ...(typeof search === "string" && { search }),
      ...(typeof sortBy === "string" && { sortBy: sortBy as "createdAt" | "price" | "rating" }),
      ...(typeof sortOrder === "string" && { sortOrder: sortOrder as "asc" | "desc" }),
      page,
      limit,
    });

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Services fetched successfully",
      data: { services: result.services, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
    });
  },
);

const getMyServices = catchAsync(async (req: Request, res: Response) => {
  const userId = req.user?.id as string;

    const { page, limit } = getPagination(req);
    const result = await serviceService.getMyServicesFromDB(userId, page, limit);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "My services fetched successfully",
    data: { services: result.services, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
  });
});

const getSingleService = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;
    const service = await serviceService.getSingleServiceFromDB(id as string);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Service fetched successfully",
      data: { service },
    });
  },
);

const updateService = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;
    const payload = req.body;

    const updatedService = await serviceService.updateServiceInDB(
      id as string,
      payload,
      req.user!.id,
      req.user!.role,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Service updated successfully",
      data: { updatedService },
    });
  },
);

const deleteService = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;

    const deletedService = await serviceService.deleteServiceFromDB(
      id as string,
      req.user!.id,
      req.user!.role,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Service deleted successfully",
      data: { deletedService },
    });
  },
);

export const serviceController = {
  createService,
  getAllServices,
  getMyServices,
  getSingleService,
  updateService,
  deleteService,
};
