export const withBookingEndAt = <T extends {
  scheduledAt: Date;
  service: { duration: number | null };
}>(booking: T) => ({
  ...booking,
  endAt: booking.service.duration === null
    ? null
    : new Date(booking.scheduledAt.getTime() + booking.service.duration * 60_000),
});

export const withBookingEndAtList = <T extends {
  scheduledAt: Date;
  service: { duration: number | null };
}>(bookings: T[]) => bookings.map(withBookingEndAt);
