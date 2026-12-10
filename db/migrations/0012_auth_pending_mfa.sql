ALTER TABLE auth_sessions
  ADD COLUMN mfa_pending_until timestamptz,
  ADD CONSTRAINT auth_sessions_pending_mfa_check
    CHECK (mfa_pending_until IS NULL OR mfa_at IS NULL);
