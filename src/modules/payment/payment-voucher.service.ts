
import PDFDocument from "pdfkit";

export interface PaymentVoucherData {
  paymentId: string;
  customerName: string;
  customerEmail: string;
  bookingId: string;
  serviceName: string;
  amount: number;
  currency: string;
  paymentMethod: string;
  transactionId: string;
  paidAt: Date;
}

export const createPaymentVoucherPdf = (
  data: PaymentVoucherData,
): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 50,
      info: {
        Title: "FieldProBD Payment Voucher",
        Author: "FieldProBD",
      },
    });

    const chunks: Buffer[] = [];

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const voucherNumber = `FPB-${data.paymentId
      .slice(0, 8)
      .toUpperCase()}`;

    doc
      .font("Helvetica-Bold")
      .fontSize(25)
      .text("FieldProBD", { align: "center" });

    doc.moveDown(0.5);

    doc
      .fontSize(18)
      .text("PAYMENT VOUCHER", { align: "center" });

    doc.moveDown(2);

    doc.font("Helvetica").fontSize(11);

    doc.text(`Voucher Number: ${voucherNumber}`);
    doc.text(`Payment ID: ${data.paymentId}`);
    doc.text(`Payment Date: ${data.paidAt.toLocaleString("en-US", { timeZone: "UTC" })} UTC`);

    doc.moveDown(1.5);

    doc.font("Helvetica-Bold").fontSize(13);
    doc.text("CUSTOMER INFORMATION");

    doc.moveDown(0.5);
    doc.font("Helvetica").fontSize(11);

    doc.text(`Customer Name: ${data.customerName}`);
    doc.text(`Email Address: ${data.customerEmail}`);
    doc.text(`Booking ID: ${data.bookingId}`);

    doc.moveDown(1.5);

    doc.font("Helvetica-Bold").fontSize(13);
    doc.text("PAYMENT DETAILS");

    doc.moveDown(0.5);
    doc.font("Helvetica").fontSize(11);

    doc.text(`Service Name: ${data.serviceName}`);
    doc.text(
      `Payment Amount: ${data.currency.toUpperCase()} ${data.amount.toFixed(2)}`,
    );
    doc.text(`Payment Method: ${data.paymentMethod}`);
    doc.text(`Transaction ID: ${data.transactionId}`);
    doc.text("Payment Status: PAID");

    doc.moveDown(2);

    doc
      .font("Helvetica-Bold")
      .fontSize(14)
      .text("PAYMENT SUCCESSFUL", { align: "center" });

    doc.moveDown(1);

    doc
      .font("Helvetica")
      .fontSize(9)
      .text(
        "This is a computer-generated payment voucher. No signature is required.",
        { align: "center" },
      );

    doc.end();
  });
};
