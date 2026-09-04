import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

/**
 * The database sink, kept as a structural type rather than an import of
 * ErrorLogsService so this file has no dependency on the error-logs module —
 * the filter has to keep working when constructed with nothing at all, which
 * is how it is unit-tested and how it behaves before the sink is wired.
 */
export interface ErrorLogSink {
  record(entry: {
    status: number;
    method: string;
    path: string;
    name: string;
    message: string;
    stack: string | null;
    userId: string | null;
    userEmail: string | null;
  }): void;
}

/**
 * Nest's own exception layer logs a stack trace for anything that is not an
 * HttpException and nothing at all for the ones we throw deliberately, and
 * neither case says which request produced it. This filter logs every failed
 * request with its method, path and caller, then returns the same body Nest
 * would have — the response shape the frontend sees is unchanged.
 *
 * Given a sink, it also writes 5xx failures to the `error_logs` table, which is
 * what the Super Admin page at `/admin/logs` reads.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  /**
   * Optional because `main.ts` constructs this filter by hand — it is a global
   * filter, not a provider, so there is no injection point. Without a sink the
   * filter is console-only, which is exactly what a test wants.
   */
  constructor(private readonly sink?: ErrorLogSink) {}

  /**
   * Statuses the frontend produces as a matter of course — an expired token on
   * a polling request, a 404 from a stale link. Still returned to the client,
   * just kept out of the log, where they would drown out real failures.
   */
  private static readonly QUIET = new Set<number>([
    HttpStatus.UNAUTHORIZED,
    HttpStatus.NOT_FOUND,
  ]);

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<
      Request & { user?: { id?: string; email?: string } }
    >();
    const response = http.getResponse<Response>();

    const isHttp = exception instanceof HttpException;
    const status = isHttp
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    // Nest's default body, reproduced: an HttpException's own payload when it
    // carries an object — that is where ValidationPipe's message array lives —
    // and a wrapped version when the exception was thrown with a bare string.
    const payload = isHttp ? exception.getResponse() : 'Internal server error';
    const body =
      typeof payload === 'object' && payload !== null
        ? payload
        : { statusCode: status, message: payload };

    if (!AllExceptionsFilter.QUIET.has(status)) {
      const who = request.user?.email ?? 'anon';
      const line = `${status} ${request.method} ${request.originalUrl} (${who}) — ${describe(exception)}`;

      if (status >= 500) {
        // Only server errors get a stack. For a 4xx the message is the whole
        // story and the stack just points at our own throw site.
        this.logger.error(
          line,
          exception instanceof Error ? exception.stack : undefined,
        );
      } else {
        this.logger.warn(line);
      }
    }

    // 5xx only. A deliberate 4xx is a working validation, not a fault, and the
    // 222 of those in this codebase would bury the rows that matter.
    //
    // `record` returns void and never throws — it must not, because the most
    // likely cause of a 500 is the database, and awaiting an insert here would
    // fail inside the filter and swallow the original error.
    if (status >= 500) {
      this.sink?.record({
        status,
        method: request.method,
        path: request.originalUrl,
        name: exception instanceof Error ? exception.name : typeof exception,
        message: describe(exception),
        stack: exception instanceof Error ? (exception.stack ?? null) : null,
        userId: request.user?.id ?? null,
        userEmail: request.user?.email ?? null,
      });
    }

    // An @Sse stream or a redirect may have flushed headers already; writing
    // again would throw inside the filter and mask the original error.
    if (response.headersSent) {
      response.end();
      return;
    }
    response.status(status).json(body);
  }
}

/** The human-readable part of an exception, whatever kind it is. */
function describe(exception: unknown): string {
  if (exception instanceof HttpException) {
    const payload = exception.getResponse();
    if (typeof payload === 'string') return payload;
    const message = (payload as { message?: unknown }).message;
    if (Array.isArray(message)) return message.join('; ');
    if (typeof message === 'string') return message;
    return JSON.stringify(payload);
  }
  if (exception instanceof Error) {
    return `${exception.name}: ${exception.message}`;
  }
  return String(exception);
}
