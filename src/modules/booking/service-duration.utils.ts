export const getBookableServiceDuration = (duration: number | null): number => {
  if (duration === null) {
    throw Object.assign(
      new Error(
        "Service duration has not been configured. An administrator must set the duration in minutes before this service can be booked.",
      ),
      { statusCode: 409 },
    );
  }

  if (!Number.isInteger(duration) || duration <= 0 || duration > 1440) {
    throw Object.assign(
      new Error(
        "Service duration is invalid. An administrator must configure a whole number of minutes from 1 to 1440 before this service can be booked.",
      ),
      { statusCode: 409 },
    );
  }

  return duration;
};
