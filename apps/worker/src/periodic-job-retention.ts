import type { Clock, DbPool } from "@pcms/core";

const RETENTION_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;
const BATCH_SIZE = 2_000;
const UTC_MINUTE = "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}";

export async function pruneCorePeriodicJobs(pool: DbPool, clock: Clock): Promise<number> {
  const cutoff = new Date(clock.now().getTime() - RETENTION_MILLISECONDS);
  // Other successful rows can be durable idempotency receipts or reopened by ID.
  const result = await pool.query(
    `WITH expired AS (
       SELECT id FROM jobs
       WHERE state = 'SUCCEEDED'
         AND origin IN ('worker.notifications', 'worker.payments')
         AND completed_at < $1
         AND payload = '{}'::jsonb
         AND idempotency_key ~ CASE
           WHEN type = 'notifications.dispatch' AND origin = 'worker.notifications'
             THEN '^notifications-dispatch:' || $3 || '$'
           WHEN type = 'payments.inbound.recover' AND origin = 'worker.payments'
             THEN '^payments-inbound-recover:' || $3 || '$'
           WHEN type = 'payments.refund.reconcile' AND origin = 'worker.payments'
             THEN '^payments-reconcile:' || $3 || '$'
         END
       ORDER BY completed_at, id
       LIMIT $2
       FOR UPDATE SKIP LOCKED
     )
     DELETE FROM jobs USING expired WHERE jobs.id = expired.id`,
    [cutoff, BATCH_SIZE, UTC_MINUTE],
  );
  return result.rowCount ?? 0;
}
