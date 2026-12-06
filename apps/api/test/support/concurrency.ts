import type { PrismaService } from '../../src/infrastructure/prisma/prisma.service.js';

/** Resolves once some query in this test file's database waits for a lock. */
export async function untilAQueryWaitsForALock(prisma: PrismaService) {
  for (let attempt = 0; attempt < 250; attempt++) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('No query blocked on a lock within 5 s');
}

/**
 * Pauses code under test at a chosen point: replace a method with one that calls
 * `pause()` first. `reached` resolves when the code gets there; it continues
 * after `release()`.
 */
export function pausePoint() {
  let arrive!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => (arrive = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  return {
    reached,
    release,
    pause: async () => {
      arrive();
      await released;
    },
  };
}

/** Resolves once `date` has passed. */
export const until = (date: Date) =>
  new Promise((resolve) =>
    setTimeout(resolve, Math.max(0, date.getTime() - Date.now()) + 20),
  );
