import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { currentLogContext, type LogContext } from './log-context.js';

/**
 * Nest's console logger, plus the ID of the request or job each line was written in:
 * `[OrdersService] [req 6f1c…] message` as text, `requestId` / `queue` + `jobId` fields
 * as JSON. Code keeps using `new Logger(...)`; nothing has to pass the IDs along.
 */
export class AppLogger extends ConsoleLogger {
  constructor(format: 'text' | 'json' = 'text') {
    super({ json: format === 'json' });
  }

  protected override formatContext(context: string): string {
    const ids = describe(currentLogContext());
    const base = super.formatContext(context);
    if (!ids) return base;
    // Grey, so the message still stands out in a terminal.
    return `${base}${this.options.colors ? `\x1B[90m${ids}\x1B[39m` : ids} `;
  }

  protected override getJsonLogObject(
    message: unknown,
    options: {
      context: string;
      logLevel: LogLevel;
      writeStreamType?: 'stdout' | 'stderr';
      errorStack?: unknown;
      params?: Record<string, unknown>;
      error?: Error;
    },
  ) {
    return {
      ...super.getJsonLogObject(message, options),
      ...currentLogContext(),
    };
  }
}

function describe(context: LogContext): string {
  if ('requestId' in context) return `[req ${context.requestId}]`;
  if ('jobId' in context) return `[job ${context.queue} ${context.jobId}]`;
  return '';
}
