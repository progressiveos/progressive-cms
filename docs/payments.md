# Payments

Contract owner: Core payment domain; trusted adapter packages provide the provider connections.

Core defines payment state, provider instances, event handling and provider capabilities. Discover the adapters actually registered on the target with `cms payments providers`; discover configured instances and capabilities separately. The accepted Core composition includes trusted T-Bank and YooKassa adapters, but their presence does not establish merchant onboarding, bank approval, sandbox acceptance, live-money acceptance or production readiness. Progressive CMS remains usable without a payment adapter, merchant account or payment data.

## Configure a provider connection

An operator with `payments.configure` can use Admin → **Payments → Providers** or the settings API. A connection starts disabled. Save its ordinary settings and credentials together, then run **Check settings**. This check validates the local schema, required credential slots, encryption key and adapter state; it makes no request to the bank. Register the callback URL shown on the connection card in the provider's own cabinet, then enable the connection only after the owner has completed the external account setup.

The [settings read operation](rest-api-map.md#get_payment_provider_instance_settings) returns the provider schema, ordinary values, settings generation, credential-slot presence, local readiness and callback URL. It never returns credential values. The [settings write operation](rest-api-map.md#save_payment_provider_instance_settings) requires `payments.configure`; send `expected_generation` from the latest read. A stale generation returns `PAYMENT_SETTINGS_CONFLICT`: reread and reconcile the intended change before saving again. Credentials are write-only: use an explicit `set` to replace a slot or `clear` to remove it; an omitted slot is unchanged. The save commits settings, credentials and audit record together. The response is not cacheable.

Provider credentials are encrypted in the instance store using the deployment runtime-secrets key referenced by `integrations.runtimeSecretsEncryptionKeySecretRef`; see [configuration](configuration-reference.md#payment-provider-credential-encryption). The key and credential values must remain in protected secret channels. Ordinary provider parameters do not contain secrets. A connection's endpoint and merchant identity cannot be changed after payment history exists; use a separate connection for another merchant or environment so refunds cannot be sent to a different account.

Creating a payment may return `payment_url` from the provider. Pass that returned URL through the approved checkout flow; never invent or hardcode a provider URL. The provider, account and site must be confirmed before a public page claims that a payment method is available. Admin's local readiness label and a successful API response are not evidence that a bank accepted a transaction.

## YooKassa and checkout extensions

The bundled `progressive-payments.yookassa` adapter is version 1.0.12. Save the `shopId` and `secretKey` as write-only credentials on its provider connection. The API defaults to `https://api.yookassa.ru/v3`. The adapter restricts the API origin and checks notification source addresses using its default allowlist or the connection's `allowedIps`. Keep reverse proxy forwarding limited to trusted peers. Register the connection's displayed webhook URL for the payment events used by your checkout and for `refund.succeeded` when using refund notifications. The merchant still configures its fiscal settings with the provider and in the checkout extension.

A server-side checkout extension registers a `payment_subject` resolver and declares `payments.create-on-behalf`. The deployment operator grants the exact extension ID and subject types through `PCMS_EXTENSION_PAYMENT_GRANTS`, a JSON map such as `{"example.checkout":["order"]}` using illustrative identifiers. Core requires a single enabled owner of the subject type as well as the operator grant. The resolver checks subject access and supplies the trusted amount, currency and optional fiscal receipt from server-side order data. Select the enabled provider instance explicitly. See [Extensions](extensions.md#extension-payment-subjects).

Pass a server-generated `returnPath` such as `/checkout/complete/` to the extension payment port. Core resolves it against the configured primary HTTPS origin. This path accepts slash-separated segments with letters, digits, underscores, dashes and non-leading periods. Query strings, fragments and absolute URLs are invalid. YooKassa returns a checkout URL only for a pending redirect confirmation on an approved HTTPS checkout origin. Redirect the browser using the returned `paymentUrl` from the extension port. The customer returning to the site does not confirm payment. Read the Core state for the authorized subject. An extension can request `get({ paymentId, proof, sync: true })` to reconcile a pending payment after the same ownership and access checks. YooKassa status reads compare the provider payment ID, amount and currency, check the CMS reference when present and require the paid flag for success.

### Fiscal snapshot for a new payment

An authorized subject resolver may return `receipt` with a contact email or a digits-only phone and 1–100 fiscal items. Each item carries its description, integer quantity, unit price in minor units, VAT code, payment mode and payment subject. The line totals must equal the payment total in its currency. The example shows the shape of the server-side result for a payment of 100.00 RUB. Choose fiscal codes according to the actual items and merchant setup.

```json
{
  "amountMinor": 10000,
  "currency": "RUB",
  "orderNumber": "EXAMPLE-001",
  "receipt": {
    "customer": {"email": "buyer@example.test"},
    "items": [
      {
        "description": "Example item",
        "quantity": 2,
        "unitAmountMinor": 5000,
        "vatCode": 1,
        "paymentMode": "full_payment",
        "paymentSubject": "commodity"
      }
    ]
  }
}
```

Core stores the fiscal snapshot encrypted for an adapter that accepts receipts and requires them for partial refunds. The first checkout owns the snapshot. If Core needs to resume creation of the same payment, it uses the saved snapshot. Construct the fiscal snapshot on the server. Keep real receipt contacts, credentials and provider payloads out of examples, payment metadata and diagnostic exports. The refund overview shows item descriptions and refundable amounts without returning the original receipt or its contact. Use product descriptions without personal data.

## Callbacks and payment state

The callback path is shown in the connection settings and is derived from the configured public origin. Provider callbacks are verified before their contents affect payment state, then stored and deduplicated. T-Bank receives plain-text `OK` only after an accepted callback; accepted duplicates are acknowledged safely. Unverified callbacks are not acknowledged as accepted and do not advance payment state. If the provider adapter is unavailable, do not assume a callback was accepted: check the provider delivery result and the CMS event history before taking action. Keep callback credentials and site-specific URLs out of public copy and diagnostic logs.

YooKassa treats `refund.succeeded` as a refund notification. Core independently reads the refund with the same merchant credentials and checks the refund ID, payment ID, amount, currency and successful status. It updates only an existing refund intent bound to that provider refund ID. If a verified notification arrives before the Worker records the provider's response, Core can retain it pending recovery. Recovery reads provider state and does not create a refund. Equal amounts alone cannot identify a refund. Duplicate notifications and a Worker confirmation of the same refund leave the confirmed total unchanged after the first application. Reconcile a refund made outside the CMS with the merchant before taking further action. A webhook does not create a matching CMS intent.

Use the payment's normalized Core state and event history; provider-specific raw statuses are diagnostic context. `cancel`, `refund` and provider status synchronization are available only when the registered adapter declares the corresponding capability. Amounts use the supported two-decimal currency model and exact minor units; Core rejects unsupported precision instead of rounding.

## Refunds are asynchronous intents

A refund request records a durable intent and schedules provider work. The request response does not mean that money has moved. Read the refund intent and payment event history to confirm the terminal result; the refunded amount changes only after provider confirmation.

Only one active refund intent is allowed per payment. `REQUESTED`, `SUBMITTED` and `NEEDS_REVIEW` block another refund while the outcome is unresolved. For an unknown provider outcome, Core follows the adapter's idempotency and lookup capabilities; do not start a second refund or resend a new key to “retry” it. `NEEDS_REVIEW` requires reconciliation against the provider before an authorized resolution. Refunds require the separate `payments.refund` permission and are audited.

In Admin, open **Payments → Payments** and select the payment. The detail shows paid, refunded and available amounts, refund history and, with `payments.events.read`, the timeline. With `payments.refund` and provider support, choose **Entire balance** or **Partial refund**. When several fiscal lines have a refundable balance, fill in the amount per item and review the confirmation. The screen refreshes while a payment or refund is pending. After a timeout or ambiguous response, read the current history before taking another action. Keep contact and card data out of the optional refund reason.

### REST examples and earlier payments

Read `GET /api/v1/payments/{paymentId}/refunds` with `payments.read`. It returns the current `payment`, intent `items`, `lines` with `description` and `remaining_minor`, plus `receipt_required` and `supports_refund`. To request a refund, POST to `/api/v1/payments/{paymentId}/refund` with `payments.refund` and the session CSRF token where applicable. Use the current `payment.refunded_amount` in minor units as `expected_refunded_minor` to guard against submitting against a stale balance. The response includes `refund_intent_id`.

For two original fiscal lines with refundable balances of 6,000 and 4,000 kopecks and no prior refunds, this requests 25.00 RUB from the first line. Keep one integer per original line, including zero for any untouched line. The sum must equal `amount` in minor units and each value must fit the line's remaining balance.

```json
{"amount":25.00,"expected_refunded_minor":0,"line_amounts_minor":[2500,0]}
```

Omit `amount` to request the entire remaining balance. With no prior refunds, a guarded full-refund request is `{"expected_refunded_minor":0}`. Core can allocate that balance automatically when the recorded fiscal history is intact. It can also allocate an amount automatically when only one line has refundable value. Other fiscal partial refunds with multiple available lines require explicit allocation. CLI and MCP accept an amount but do not expose the allocation or balance guard. Use Admin or REST when those fields are needed. If Core reports `PAYMENT_REFUND_IN_PROGRESS` or `PAYMENT_REFUND_EXCEEDS_AMOUNT`, reread the overview. A fiscal allocation that fails validation returns `PAYMENT_REQUEST_INVALID`.

A one-shot refund equal to the original payment amount can be requested without an original fiscal snapshot if nothing was refunded before and the provider supports the operation. For a YooKassa extension or order payment, any refund smaller than the original payment needs a readable original snapshot and usable allocation history. This includes refunding the entire remainder after an earlier partial refund. Migration does not reconstruct historical receipts or missing allocations. If the original receipt is missing, unreadable or inconsistent, reconcile with the merchant before taking further action. Standalone lead payments use their existing non-checkout flow. The provider still decides whether to accept a refund.

See the [REST operations](rest-api-map.md#rest-payments), [MCP tools](mcp-map.md) and [CLI](cli-map.md) for request shapes and permissions. Availability depends on the installed adapter and its connection.

[Documentation index](index.md)
