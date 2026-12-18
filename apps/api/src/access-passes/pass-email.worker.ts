import { Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { PassEmailService } from "./pass-email.service.js";

/** Drains the durable access-pass email outbox once a minute. */
@Injectable()
export class PassEmailWorker {
  private readonly logger = new Logger(PassEmailWorker.name);

  constructor(private readonly emails: PassEmailService) {}

  @Interval(60_000)
  async tick() {
    try {
      const sent = await this.emails.processDue();
      if (sent > 0) {
        this.logger.log(`Delivered ${sent} access-pass email(s)`);
      }
    } catch (error) {
      this.logger.error(
        `Access-pass email worker failed: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
  }
}
