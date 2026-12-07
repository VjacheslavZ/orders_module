import { randomUUID } from 'node:crypto';
import { ClsServiceManager, type ClsService } from 'nestjs-cls';

/** The request's ID: taken from the client if it is a safe value, always sent back. */
export const REQUEST_ID_HEADER = 'X-Request-Id';

/** What every log line written inside a request or a job is tagged with. */
export type LogContext =
  | { requestId: string }
  | { queue: string; jobId: string }
  | Record<string, never>;

const JOB = 'log.job';

/**
 * The client's request ID if it is safe to log (letters, digits and `._:-`, at most
 * 128 characters: nothing that can break a log line), otherwise a new UUID.
 */
export function requestIdFrom(header: unknown): string {
  return typeof header === 'string' && /^[\w.:-]{1,128}$/.test(header)
    ? header
    : randomUUID();
}

/** Tags the rest of the current CLS context (one job) with its queue and job ID. */
export function setJobLogContext(
  cls: ClsService,
  queue: string,
  jobId: string,
) {
  cls.set(JOB, { queue, jobId });
}

/**
 * The IDs of the request or job running now, read from its CLS context: the CLS ID for
 * an HTTP request (set by the CLS middleware), the queue and job ID for a job.
 */
export function currentLogContext(): LogContext {
  const cls = ClsServiceManager.getClsService();
  if (!cls.isActive()) return {};
  const job = cls.get<{ queue: string; jobId: string } | undefined>(JOB);
  if (job) return job;
  const requestId = cls.getId();
  return requestId ? { requestId } : {};
}
