-- Preserve earlier projection rows as unbound. A subject-only row is not
-- authoritative evidence linking an ID application, assignment and principal.
ALTER TABLE auth_oidc_assignments
  ADD COLUMN application_id uuid,
  ADD COLUMN assignment_id uuid UNIQUE,
  ADD COLUMN principal_id uuid,
  ADD COLUMN provisioning_mode text,
  ADD COLUMN receipt_status text,
  ADD COLUMN receipt_account_ref text,
  ADD UNIQUE (application_id, principal_id),
  ADD CONSTRAINT auth_oidc_assignment_wire_binding CHECK (
    (application_id IS NULL AND assignment_id IS NULL AND principal_id IS NULL
      AND provisioning_mode IS NULL AND receipt_status IS NULL AND receipt_account_ref IS NULL)
    OR (application_id IS NOT NULL AND assignment_id IS NOT NULL AND principal_id IS NOT NULL
      AND provisioning_mode IS NOT NULL AND provisioning_mode IN ('JIT','APPLICATION_API','EXISTING_ACCOUNT_LINK')
      AND receipt_status IS NOT NULL AND receipt_status IN ('LINKED','PROVISIONED','PENDING','NOT_REQUIRED')
      AND ((status='ASSIGNED' AND receipt_status IN ('LINKED','PROVISIONED','PENDING'))
        OR (status<>'ASSIGNED' AND receipt_status='NOT_REQUIRED'))
      AND ((receipt_status IN ('LINKED','PROVISIONED')) = (receipt_account_ref IS NOT NULL)))
  );
