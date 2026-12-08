import { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { adminService } from "./admin.service";
import { serviceCategoryService } from "../service-category/serviceCategory.service";
import { getAuditLogs } from "./auditLog.service";
import { getPagination } from "../../utils/pagination";

const getAllUsers = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { page, limit } = getPagination(req);
    const { search, role, activeStatus, sortOrder } = req.query;
    const result = await adminService.getAllUsersFromDB({
      page, limit,
      ...(typeof search === "string" && { search }),
      ...(typeof role === "string" && { role: role as import("../../../generated/prisma/enums").Role }),
      ...(typeof activeStatus === "string" && { activeStatus: activeStatus as import("../../../generated/prisma/enums").ActiveStatus }),
      ...(typeof sortOrder === "string" && { sortOrder: sortOrder as "asc" | "desc" }),
    });

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Users fetched successfully",
      data: { users: result.users, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
    });
  },
);

const updateUserStatus = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;
    const payload = req.body;

    const updatedUser = await adminService.updateUserStatusInDB(
      id as string,
      payload,
      req.user!.id,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "User status updated successfully",
      data: { updatedUser },
    });
  },
);

const getAllBookings = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { page, limit } = getPagination(req);
    const { status, sortOrder } = req.query;
    const result = await adminService.getAllBookingsFromDB({
      page, limit,
      ...(typeof status === "string" && { status: status as import("../../../generated/prisma/enums").BookingStatus }),
      ...(typeof sortOrder === "string" && { sortOrder: sortOrder as "asc" | "desc" }),
    });

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Bookings fetched successfully",
      data: { bookings: result.bookings, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
    });
  },
);

const getAllCategories = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { page, limit } = getPagination(req);
    const result = await serviceCategoryService.getAllServiceCategoriesFromDB(page, limit);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Categories fetched successfully",
      data: { categories: result.serviceCategories, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
    });
  },
);

const createCategory = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const payload = req.body;

    const category =
      await serviceCategoryService.createServiceCategoryIntoDB(payload, req.user!.id);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.CREATED,
      message: "Category created successfully",
      data: { category },
    });
  },
);

const getDashboardStats = catchAsync(async (_req: Request, res: Response) => {
  const stats = await adminService.getDashboardStats();
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Admin dashboard statistics fetched successfully",
    data: { stats },
  });
});

const getAuditLogEntries = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = getPagination(req);
  const result = await getAuditLogs(page, limit);
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Audit logs fetched successfully",
    data: { logs: result.logs, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
  });
});

export const adminController = {
  getAllUsers,
  updateUserStatus,
  getAllBookings,
  getAllCategories,
  createCategory,
  getDashboardStats,
  getAuditLogEntries,
};
