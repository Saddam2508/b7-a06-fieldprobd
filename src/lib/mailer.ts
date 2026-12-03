
import { createTransport, type SendMailOptions } from "nodemailer";

const smtpPort = Number(process.env.SMTP_PORT || 587);

export const transporter = createTransport({
  host: process.env.SMTP_HOST,
  port: smtpPort,
  secure: smtpPort === 465,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

export const sendEmail = async (options: SendMailOptions) => {
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;

  if (!from) {
    throw new Error("SMTP_FROM or SMTP_USER is not configured");
  }

  return transporter.sendMail({
    from,
    ...options,
  });
};
