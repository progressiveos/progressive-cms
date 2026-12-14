-- The original checkout receipt contains contact data. Keep only ciphertext
-- outside payment metadata, event payloads, jobs and public payment views.
CREATE TABLE payment_fiscal_snapshot (
  payment_id uuid PRIMARY KEY REFERENCES payment(id) ON DELETE CASCADE,
  receipt_enc bytea NOT NULL
);
-- Amount in minor units per original line (including zeroes). Immutable across retries.
ALTER TABLE payment_refund ADD COLUMN receipt_allocation jsonb
  CHECK (jsonb_typeof(receipt_allocation) = 'array');
