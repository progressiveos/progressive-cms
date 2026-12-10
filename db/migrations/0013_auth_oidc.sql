ALTER TABLE auth_sessions
  ADD COLUMN oidc_issuer text,
  ADD COLUMN oidc_client_id text,
  ADD COLUMN oidc_subject text,
  ADD COLUMN oidc_sid text,
  ADD CONSTRAINT auth_sessions_oidc_provenance CHECK (
    (oidc_issuer IS NULL AND oidc_client_id IS NULL AND oidc_subject IS NULL AND oidc_sid IS NULL)
    OR (oidc_issuer IS NOT NULL AND oidc_client_id IS NOT NULL AND oidc_subject IS NOT NULL)
  );

CREATE INDEX auth_sessions_oidc_live_idx
  ON auth_sessions (oidc_issuer, oidc_client_id, oidc_subject, oidc_sid)
  WHERE revoked_at IS NULL AND oidc_issuer IS NOT NULL;

CREATE TABLE auth_oidc_identities (
  issuer text NOT NULL,
  subject text NOT NULL,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  unlinked_at timestamptz,
  PRIMARY KEY (issuer, subject)
);

CREATE UNIQUE INDEX auth_oidc_active_user_issuer
  ON auth_oidc_identities (user_id, issuer)
  WHERE user_id IS NOT NULL AND unlinked_at IS NULL;

CREATE TABLE auth_oidc_link_requests (
  request_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE auth_oidc_attempts (
  state_hash text PRIMARY KEY,
  browser_hash text NOT NULL,
  nonce text NOT NULL,
  verifier text NOT NULL,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  local_session_id uuid REFERENCES auth_sessions(id) ON DELETE CASCADE,
  operator_id text,
  claimed_at timestamptz,
  expires_at timestamptz NOT NULL,
  CHECK ((user_id IS NULL) = (local_session_id IS NULL))
);

CREATE TABLE auth_oidc_logout_events (
  issuer text NOT NULL,
  client_id text NOT NULL,
  event_id text NOT NULL,
  subject text,
  sid text,
  issued_at timestamptz NOT NULL,
  PRIMARY KEY (issuer, client_id, event_id),
  CONSTRAINT auth_oidc_logout_target CHECK (subject IS NOT NULL OR sid IS NOT NULL)
);

ALTER TABLE auth_oidc_identities ADD COLUMN provisioning_status text NOT NULL
  CHECK (provisioning_status IN ('LINKED', 'PROVISIONED'));

CREATE TABLE auth_oidc_assignments (
  issuer text NOT NULL,
  client_id text NOT NULL,
  subject text NOT NULL,
  assignment_version bigint NOT NULL CHECK (assignment_version > 0),
  status text NOT NULL CHECK (status IN ('ASSIGNED', 'SUSPENDED', 'REVOKED')),
  revoked_sessions integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, client_id, subject)
);
