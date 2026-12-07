import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { CLS_ID, type ClsService } from 'nestjs-cls';
import { REQUEST_ID_HEADER, requestIdFrom } from './log-context.js';

const logger = new Logger('HTTP');

/**
 * Express middleware, mounted before the CLS middleware:
 * - gives the request its ID (the client's `X-Request-Id` if safe, else a new one) and
 *   sends it back, so a client or support can quote it;
 * - puts the ID where the CLS middleware's `idGenerator` reads it, so every line logged
 *   while handling the request carries it;
 * - logs one line per request once the response is sent: method, URL, status, time.
 *   Health checks (every few seconds from Docker) are not logged.
 */
export function requestLogging(cls: ClsService) {
  return (req: Request, res: Response, next: NextFunction) => {
    const id = requestIdFrom(req.headers[REQUEST_ID_HEADER.toLowerCase()]);
    req.headers[REQUEST_ID_HEADER.toLowerCase()] = id;
    res.setHeader(REQUEST_ID_HEADER, id);

    if (req.originalUrl !== '/api/health') {
      const started = performance.now();
      res.on('finish', () => {
        const ms = Math.round(performance.now() - started);
        // Log in a context with the ID: some responses end before the CLS middleware
        // gives the request one (a CORS preflight, answered by the CORS middleware).
        cls.run({ ifNested: 'inherit' }, () => {
          cls.set(CLS_ID, id);
          logger.log(
            `${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`,
          );
        });
      });
    }
    next();
  };
}
