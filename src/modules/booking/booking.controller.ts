import { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { bookingService } from "./booking.service";
import { Role } from "../../../generated/prisma/enums";
import { getPagination } from "../../utils/pagination";

const createBooking = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const customerId = req.user?.id as string;
    const payload = req.body;

    const booking = await bookingService.createBookingIntoDB(
      customerId,
      payload,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.CREATED,
      message: "Booking created successfully",
      data: { booking },
    });
  },
);

const getAllBookings = catchAsync(async (req, res) => {
  const userId = req.user!.id;
  const role = req.user!.role;
  const { page, limit } = getPagination(req);

  let result;

  if (role === Role.CUSTOMER) {
    result = await bookingService.getBookingsForCustomerUserFromDB(userId, page, limit);
  } else if (role === Role.TECHNICIAN) {
    result = await bookingService.getBookingsForTechnicianUserFromDB(userId, page, limit);
  } else if (role === Role.ADMIN) {
    result = await bookingService.getAllBookingsFromDB(page, limit);
  } else {
    throw new Error("You are not allowed to access bookings");
  }

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Bookings fetched successfully",
    data: { bookings: result.bookings, pagination: { page: result.page, limit: result.limit, total: result.total, totalPages: result.totalPages } },
  });
});

const getSingleBooking = catchAsync(async (req, res) => {
  const { id } = req.params;
  const userId = req.user!.id;
  const role = req.user!.role;

  const booking = await bookingService.getSingleBookingForUserFromDB(
    id as string,
    userId,
    role,
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Booking fetched successfully",
    data: { booking },
  });
});

const updateBooking = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;
    const payload = req.body;

    const updatedBooking = await bookingService.updateBookingInDB(
      id as string,
      payload,
      req.user!.id,
      req.user!.role,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Booking updated successfully",
      data: { updatedBooking },
    });
  },
);

const updateBookingStatus = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;
    const payload = req.body;

    const updatedBooking = await bookingService.updateBookingStatusInDB(
      id as string,
      payload,
      req.user!.id,
      req.user!.role,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Booking status updated successfully",
      data: { updatedBooking },
    });
  },
);

const deleteBooking = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const { id } = req.params;

    const deletedBooking = await bookingService.deleteBookingFromDB(
      id as string,
      req.user!.id,
      req.user!.role,
    );

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Booking deleted successfully",
      data: { deletedBooking },
    });
  },
);

const cancelBooking = catchAsync(async (req, res) => {
  const { id } = req.params;
  const userId = req.user!.id;

  const updatedBooking =
    await bookingService.cancelBookingForCustomerUserFromDB(
      id as string,
      userId,
      req.user!.role,
    );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Booking cancelled successfully",
    data: { updatedBooking },
  });
});

export const bookingController = {
  createBooking,
  getAllBookings,
  getSingleBooking,
  updateBooking,
  updateBookingStatus,
  deleteBooking,
  cancelBooking,
};
