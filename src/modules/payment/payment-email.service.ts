
import { sendEmail } from "../../lib/mailer";
import {
  createPaymentVoucherPdf,
  type PaymentVoucherData,
} from "./payment-voucher.service";

export const sendPaymentVoucherEmail = async (
  data: PaymentVoucherData,
) => {
  const pdfBuffer = await createPaymentVoucherPdf(data);

  return sendEmail({
    to: data.customerEmail,
    subject: `Payment Voucher - FieldProBD | ${data.bookingId}`,
    text: `Dear ${data.customerName},

Your payment has been received successfully.

Please find your payment voucher attached to this email.

Thank you for choosing FieldProBD.

Regards,
FieldProBD Team`,
    attachments: [
      {
        filename: `Payment-Voucher-${data.paymentId}.pdf`,
        content: pdfBuffer,
        contentType: "application/pdf",
      },
    ],
  });
};
