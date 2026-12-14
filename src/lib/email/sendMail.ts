import nodemailer, { type Transporter } from "nodemailer";
import sgMail from "@sendgrid/mail";

type SendMailParams = {
  to: string | string[];
  subject: string;
  html: string;
};

let cachedSmtpKey = "";
let cachedTransporter: Transporter | null = null;
let lastSendGridApiKey = "";

function getPooledTransporter(
  host: string,
  port: number,
  user: string,
  password: string,
): Transporter {
  const key = `${host}:${port}:${user}:${port === 465}`;
  if (cachedTransporter && cachedSmtpKey === key) {
    return cachedTransporter;
  }

  if (cachedTransporter) {
    try {
      cachedTransporter.close();
    } catch {
      // Ignore close error when rotating SMTP configuration.
    }
  }

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass: password },
    pool: true,
    maxConnections: 3,
    maxMessages: 100,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  cachedSmtpKey = key;
  return cachedTransporter;
}

export async function sendMail({ to, subject, html }: SendMailParams) {
  const provider = (process.env.EMAIL_PROVIDER ?? "smtp").toLowerCase();
  const fromEmail = process.env.EMAIL_FROM ?? process.env.SENDGRID_FROM_EMAIL;

  console.log(`[sendMail] provider=${provider} from=${fromEmail} to=${JSON.stringify(to)}`);

  if (!fromEmail) {
    throw new Error("EMAIL_FROM or SENDGRID_FROM_EMAIL is not configured");
  }

  if (provider === "sendgrid") {
    const apiKey = process.env.SENDGRID_API_KEY;
    if (!apiKey) throw new Error("SENDGRID_API_KEY is not configured");

    if (lastSendGridApiKey !== apiKey) {
      sgMail.setApiKey(apiKey);
      lastSendGridApiKey = apiKey;
    }
    await sgMail.send({
      to: Array.isArray(to) ? to : [to],
      from: fromEmail,
      subject,
      html,
    });
    return;
  }

  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT ?? 587);
  const user = process.env.SMTP_USER ?? process.env.SMTP_USERNAME;
  const password = process.env.SMTP_PASS ?? process.env.SMTP_PASSWORD;

  if (!host || !user || !password) {
    throw new Error("SMTP_HOST, SMTP_USER, and SMTP_PASS are required");
  }

  const transporter = getPooledTransporter(host, port, user, password);

  await transporter.sendMail({
    to: Array.isArray(to) ? to : [to],
    from: fromEmail,
    subject,
    html,
  });
}


