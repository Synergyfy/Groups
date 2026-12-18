import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Response } from "express";

/**
 * Normalises API errors while preserving structured exception bodies
 * (`code`, `details`, validation arrays, etc.) so the web client can react to
 * typed errors such as DASHBOARD_PAGE_DISABLED without losing pageKey details.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const payload = { statusCode: status, ...(raw as Record<string, unknown>) };
        response.status(status).json(payload);
        return;
      }
      response.status(status).json({
        statusCode: status,
        message:
          typeof raw === "string" ? raw : exception.message || "Request failed",
      });
      return;
    }

    this.logger.error(
      exception instanceof Error
        ? exception.stack ?? exception.message
        : String(exception),
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected error occurred.",
    });
  }
}
