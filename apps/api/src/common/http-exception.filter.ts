import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { STATUS_CODES } from 'http';
import type { Response } from 'express';

/** Guarantees every error body has { statusCode, error, message }, even when a service attached extra fields
 *  (e.g. existingCustomerId, problems, currentVersion) by passing a custom object to an exception. */
@Catch(HttpException)
export class NormalizedHttpExceptionFilter implements ExceptionFilter {
  catch(exception: HttpException, host: ArgumentsHost) {
    const status = exception.getStatus();
    const raw = exception.getResponse();
    const base = typeof raw === 'string' ? { message: raw } : (raw as Record<string, unknown>);
    host.switchToHttp().getResponse<Response>().status(status).json({ statusCode: status, error: STATUS_CODES[status], ...base });
  }
}
