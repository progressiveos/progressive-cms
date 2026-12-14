import type { DbClient, PaymentReceipt } from "@pcms/core";
import { PaymentError } from "./errors.js";
import { toMinorUnits } from "./money.js";
import type { Payment } from "./payments.js";
import type { PaymentSecretBox } from "./runtime-secrets.js";

type FiscalPayment = Pick<Payment, "id" | "amount" | "currency" | "refundedAmount">;

function invalid(): never {
  throw new PaymentError("PAYMENT_REQUEST_INVALID", "invalid refund receipt allocation");
}

function totals(receipt: PaymentReceipt, payment: FiscalPayment) {
  const amounts = receipt.items.map(({ quantity, unitAmountMinor }) => {
    if (!Number.isSafeInteger(quantity) || quantity < 1 ||
        !Number.isSafeInteger(unitAmountMinor) || unitAmountMinor < 1 ||
        !Number.isSafeInteger(quantity * unitAmountMinor)) invalid();
    return quantity * unitAmountMinor;
  });
  if (amounts.length < 1 || amounts.length > 100 ||
      amounts.reduce((sum, value) => sum + value, 0) !== toMinorUnits(payment.amount, payment.currency))
    invalid();
  return amounts;
}

export async function saveReceipt(
  tx: DbClient, box: PaymentSecretBox | undefined, payment: FiscalPayment, receipt: PaymentReceipt,
) {
  if (!box) throw new PaymentError("PAYMENT_CREDENTIALS_KEY_MISSING", "receipt encryption unavailable");
  totals(receipt, payment);
  const blob = box.encrypt(JSON.stringify({ paymentId: payment.id, receipt }));
  await tx.query("INSERT INTO payment_fiscal_snapshot (payment_id, receipt_enc) VALUES ($1, $2)",
    [payment.id, blob]);
}

export async function readReceipt(
  tx: DbClient, box: PaymentSecretBox | undefined, payment: FiscalPayment,
): Promise<PaymentReceipt | undefined> {
  const { rows } = await tx.query<{ receipt_enc: Buffer }>(
    "SELECT receipt_enc FROM payment_fiscal_snapshot WHERE payment_id = $1", [payment.id]);
  if (!rows[0]) return undefined;
  if (!box) throw new PaymentError("PAYMENT_CREDENTIALS_KEY_MISSING", "receipt encryption unavailable");
  try {
    const saved = JSON.parse(box.decrypt(Buffer.from(rows[0].receipt_enc)));
    if (saved.paymentId !== payment.id) invalid();
    totals(saved.receipt, payment);
    return saved.receipt;
  } catch {
    throw new PaymentError("PAYMENT_CREDENTIALS_UNREADABLE", "receipt unavailable");
  }
}

function validateAmounts(values: unknown, limits: readonly number[], total: number): number[] {
  if (!Array.isArray(values) || values.length !== limits.length ||
      values.some((value, index) => !Number.isSafeInteger(value) || value < 0 || value > limits[index]!) ||
      values.reduce((sum, value) => sum + value, 0) !== total) invalid();
  return values;
}

// Caller locks the payment before reading the ledger. Active/unknown intents
// block the entire next operation via the existing single-active guard.
export async function remainingLines(tx: DbClient, payment: FiscalPayment, receipt: PaymentReceipt) {
  const remaining = totals(receipt, payment);
  const history = await tx.query<{ receipt_allocation: unknown; amount: string }>(
    "SELECT receipt_allocation, amount FROM payment_refund WHERE payment_id=$1 AND status='SUCCEEDED'",
    [payment.id]);
  for (const row of history.rows) {
    const used = validateAmounts(row.receipt_allocation, remaining,
      toMinorUnits(Number(row.amount), payment.currency));
    used.forEach((value, index) => { remaining[index] = remaining[index]! - value; });
  }
  if (remaining.reduce((sum, value) => sum + value, 0) !==
      toMinorUnits(payment.amount, payment.currency) - toMinorUnits(payment.refundedAmount, payment.currency))
    invalid();
  return remaining;
}

export function allocateRefund(remaining: number[], total: number, requested?: readonly number[]) {
  if (requested !== undefined) return validateAmounts(requested, remaining, total);
  if (remaining.reduce((sum, value) => sum + value, 0) === total) return remaining;
  if (remaining.filter(value => value > 0).length !== 1) invalid();
  return validateAmounts(remaining.map(value => value > 0 ? total : 0), remaining, total);
}

export function refundReceipt(
  receipt: PaymentReceipt, payment: FiscalPayment, amount: number, allocation: unknown,
): PaymentReceipt {
  const values = validateAmounts(allocation, totals(receipt, payment), toMinorUnits(amount, payment.currency));
  const items: PaymentReceipt["items"][number][] = [];
  receipt.items.forEach((item, index) => {
    const minor = values[index]!;
    // Preserve full units at original price and at most one reduced-price unit.
    const whole = Math.floor(minor / item.unitAmountMinor);
    const tail = minor % item.unitAmountMinor;
    if (whole) items.push({ ...item, quantity: whole });
    if (tail) items.push({ ...item, quantity: 1, unitAmountMinor: tail });
  });
  if (!items.length || items.length > 100) invalid();
  return { customer: receipt.customer, items };
}
