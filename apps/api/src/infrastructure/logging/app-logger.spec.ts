import { CLS_ID, ClsServiceManager } from 'nestjs-cls';
import { AppLogger } from './app-logger.js';
import { requestIdFrom, setJobLogContext } from './log-context.js';

/** What `log()` printed, as text (colours off, so lines are plain). */
function capture(write: () => void): string {
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    write();
    return spy.mock.calls.map(([chunk]) => String(chunk)).join('');
  } finally {
    spy.mockRestore();
  }
}

const cls = ClsServiceManager.getClsService();
const inRequest = (id: string, fn: () => void) =>
  cls.run(() => {
    cls.set(CLS_ID, id);
    fn();
  });
const inJob = (queue: string, jobId: string, fn: () => void) =>
  cls.run(() => {
    setJobLogContext(cls, queue, jobId);
    fn();
  });

describe('AppLogger', () => {
  beforeEach(() => vi.stubEnv('NO_COLOR', '1'));
  afterEach(() => vi.unstubAllEnvs());

  describe('as text', () => {
    it('tags a line written in a request with the request ID', () => {
      const out = capture(() =>
        inRequest('req-1', () =>
          new AppLogger().log('Order placed', 'OrdersService'),
        ),
      );
      expect(out).toContain('[OrdersService] [req req-1] Order placed');
    });

    it('tags a line written in a job with its queue and job ID', () => {
      const out = capture(() =>
        inJob('refund.process', 'job-7', () =>
          new AppLogger().log('Job done', 'QueueService'),
        ),
      );
      expect(out).toContain(
        '[QueueService] [job refund.process job-7] Job done',
      );
    });

    it('adds nothing outside a request or job', () => {
      const out = capture(() =>
        new AppLogger().log('Worker started', 'Worker'),
      );
      expect(out).toContain('[Worker] Worker started');
      expect(out).not.toContain('[req');
      expect(out).not.toContain('[job');
    });
  });

  describe('as JSON', () => {
    const parse = (out: string) =>
      JSON.parse(out.trim()) as Record<string, unknown>;

    it('adds requestId as a field', () => {
      const out = capture(() =>
        inRequest('req-1', () =>
          new AppLogger('json').log('Order placed', 'OrdersService'),
        ),
      );
      expect(parse(out)).toMatchObject({
        level: 'log',
        context: 'OrdersService',
        message: 'Order placed',
        requestId: 'req-1',
      });
    });

    it('adds queue and jobId as fields', () => {
      const out = capture(() =>
        inJob('refund.process', 'job-7', () =>
          new AppLogger('json').warn('Job failed', 'QueueService'),
        ),
      );
      expect(parse(out)).toMatchObject({
        level: 'warn',
        message: 'Job failed',
        queue: 'refund.process',
        jobId: 'job-7',
      });
    });
  });
});

describe('requestIdFrom', () => {
  it('keeps a safe client ID', () => {
    expect(requestIdFrom('7f3c2a10-trace.42:a_b')).toBe(
      '7f3c2a10-trace.42:a_b',
    );
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['too long', 'a'.repeat(129)],
    ['with spaces', 'a b'],
    ['with a line break', 'a\nfake log line'],
    ['repeated', ['a', 'b']],
  ])('replaces a %s ID with a new UUID', (_, header) => {
    expect(requestIdFrom(header)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });
});
