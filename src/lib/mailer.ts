// ORZARYN — mailer adapter (Phase 2, KI-5).
// Contract first: sendMail is the only surface invitations/verification use.
// Default adapter is "console" (dev/staging): it logs a redacted event and
// reports `delivered: false` honestly — it NEVER pretends mail was sent.
// Set APP_EMAIL_FROM (+ a real provider adapter added behind this interface)
// to deliver for real; callers must surface the delivered flag to operators.
import { logger } from "./logger";

const log = logger("mailer");

export interface OutboundMail {
  to: string;
  subject: string;
  text: string;
}

export interface MailResult {
  delivered: boolean;
  adapter: string;
}

export async function sendMail(mail: OutboundMail): Promise<MailResult> {
  const from = (process.env.APP_EMAIL_FROM ?? "").trim();
  if (!from) {
    log.warn("mail.not_configured", { toDomain: mail.to.split("@")[1] ?? "?", subject: mail.subject });
    return { delivered: false, adapter: "console" };
  }
  // A real SMTP/SES/HTTP adapter plugs in here behind the same contract.
  // Until one is configured and tested, claiming delivery would be fake —
  // so this reports not-delivered rather than a false success.
  log.warn("mail.adapter_unconfigured", { toDomain: mail.to.split("@")[1] ?? "?", subject: mail.subject });
  return { delivered: false, adapter: "unconfigured" };
}
