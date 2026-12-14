/** Server-side fiscal snapshot. Amounts are per unit in the payment's minor units. */
export interface PaymentReceipt {
  readonly customer: { readonly email?: string; readonly phone?: string };
  readonly items: readonly {
    readonly description: string;
    readonly quantity: number;
    readonly unitAmountMinor: number;
    readonly vatCode: number;
    readonly paymentMode: string;
    readonly paymentSubject: string;
  }[];
}
