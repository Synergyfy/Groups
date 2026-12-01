import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { PassEmail } from "../generated/prisma/client.js";
import { jsonObject } from "../admin/admin.mappers.js";
import { MailService } from "../mail/mail.service.js";
import {
  accessPassCodeEmail,
  accessPassRevokedEmail,
} from "../mail/mail.templates.js";
import { PrismaService } from "../prisma/prisma.service.js";

/** Retry backoff in minutes, indexed by attempt number (capped). */
const BACKOFF_MINUTES = [1, 5, 15, 60, 240];

@Injectable()
export class PassEmailService {
  private readonly logger = new Logger(PassEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  /** Claim and deliver due outbox rows. Safe to run concurrently. */
  async processDue(limit = 25): Promise<number> {
    const due = await this.prisma.passEmail.findMany({
      where: {
        status: { in: ["pending", "failed"] },
        nextAttemptAt: { lte: new Date() },
      },
      orderBy: { createdAt: "asc" },
      take: limit,
    });

    let sent = 0;
    for (const row of due) {
      const claimed = await this.prisma.passEmail.updateMany({
        where: { id: row.id, status: { in: ["pending", "failed"] } },
        data: { status: "processing" },
      });
      if (claimed.count === 0) continue;

      try {
        const rendered = this.render(row);
        const result = await this.mail.send({
          to: row.toEmail,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          tags: [{ name: "kind", value: row.kind }],
        });

        if (result.sent) {
          sent += 1;
          await this.prisma.passEmail.update({
            where: { id: row.id },
            data: {
              status: "sent",
              sentAt: new Date(),
              attempts: { increment: 1 },
              lastError: null,
            },
          });
        } else {
          await this.retry(row, result.reason ?? "Mail was not sent.");
        }
      } catch (error) {
        await this.retry(
          row,
          error instanceof Error ? error.message : "unknown error",
        );
      }
    }

    return sent;
  }

  private async retry(row: PassEmail, reason: string) {
    const attempts = row.attempts + 1;
    const exhausted = attempts >= row.maxAttempts;
    const minutes = BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length) - 1];
    await this.prisma.passEmail.update({
      where: { id: row.id },
      data: {
        status: exhausted ? "failed" : "pending",
        attempts,
        lastError: reason.slice(0, 500),
        nextAttemptAt: new Date(Date.now() + minutes * 60 * 1000),
      },
    });
    this.logger.warn(
      `Access pass email ${row.id} (${row.kind}) to ${row.toEmail} attempt ${attempts}: ${reason}`,
    );
  }

  private render(row: PassEmail): {
    subject: string;
    html: string;
    text: string;
  } {
    const payload = jsonObject(row.payload);
    if (row.kind === "revocation") {
      return accessPassRevokedEmail({
        planName: String(payload.planName ?? row.subject),
        reason: String(payload.reason ?? "Revoked by an administrator."),
      });
    }

    const webUrl =
      this.config.get<string>("WEB_PUBLIC_URL", "http://localhost:4088") ??
      "http://localhost:4088";
    return accessPassCodeEmail({
      code: String(payload.code ?? ""),
      planName: String(payload.planName ?? "Access pass"),
      durationDays: Number(payload.durationDays ?? 0) || 30,
      redeemUrl: `${webUrl.replace(/\/+$/, "")}/business/plan`,
    });
  }
}
