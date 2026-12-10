CREATE INDEX jobs_core_periodic_retention_idx ON jobs (completed_at, id)
WHERE state = 'SUCCEEDED' AND origin IN ('worker.notifications', 'worker.payments');
