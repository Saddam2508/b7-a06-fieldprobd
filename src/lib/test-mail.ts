
import "dotenv/config";
import { transporter } from "./mailer";

const testConnection = async () => {
  try {
    await transporter.verify();
    console.log("SMTP connection successful!");
    console.log("Gmail SMTP is ready to send emails.");
  } catch (error) {
    console.error("SMTP connection failed:", error);
    process.exitCode = 1;
  }
};

testConnection();
