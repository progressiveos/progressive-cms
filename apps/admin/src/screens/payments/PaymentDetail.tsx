import { useEffect, useRef, useState } from "react";
import { ApiError, apiGet, apiPost, describeApiError } from "../../api/client.js";
import { useAuth } from "../../auth/AuthContext.js";
import { Badge, Button, Card, ErrorPanel, Field, Input, Spinner } from "../../design/ui.js";
import { t } from "../../i18n/index.js";
import type { PaymentWire } from "./PaymentsScreen.js";

interface Refund {
  id: string;
  status: string;
  amount: number;
  last_error: string | null;
  created_at: string;
}

interface Overview {
  payment: PaymentWire;
  items: Refund[];
  lines: { description: string; remaining_minor: number }[];
  receipt_required: boolean;
  supports_refund: boolean;
}

interface PaymentEvent {
  id: string;
  event_type: string;
  created_at: string;
}

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function money(minor: number, currency: string) {
  return `${(minor / 100).toFixed(2)} ${currency}`;
}

function parseMinor(text: string) {
  const value = text.trim().replace(",", ".");
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return NaN;
  const [units, cents = ""] = value.split(".");
  return Number(units) * 100 + Number(cents.padEnd(2, "0"));
}

export function orderNumber(payment: PaymentWire) {
  const number = payment.metadata?.order_number;
  return payment.subject_type === "order" && typeof number === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(number)
    ? number : null;
}

function refundNote(refund: Refund) {
  if (refund.status === "NEEDS_REVIEW") return t("payments.needs_review_hint");
  if (refund.status !== "FAILED") return null;
  if (refund.last_error === "RECEIPT_REJECTED") return t("payments.receipt_rejected");
  if (refund.last_error === "RECEIPT_UNAVAILABLE") return t("payments.receipt_missing");
  return t("payments.refusal");
}

function RefundForm({ data, remaining, send }: {
  data: Overview;
  remaining: number;
  send: (action: "refund", body: Record<string, unknown>) => void;
}) {
  const { payment, lines, receipt_required } = data;
  const [partial, setPartial] = useState(false);
  const [amount, setAmount] = useState("");
  const [parts, setParts] = useState<Record<number, string>>({});
  const [reason, setReason] = useState("");
  const missing = receipt_required && lines.length === 0;
  const multiple = partial && lines.filter(line => line.remaining_minor > 0).length > 1;
  const amounts = lines.map((_, index) => parseMinor(parts[index] || "0"));
  const total = !partial ? remaining : multiple
    ? amounts.reduce((sum, value) => sum + value, 0) : parseMinor(amount);
  const valid = Number.isSafeInteger(total) && total > 0 && (partial ? total < remaining : total === remaining) &&
    (!multiple || amounts.every((value, index) => value <= lines[index]!.remaining_minor));
  const formatted = money(total, payment.currency);
  const submit = () => {
    if (!valid || !window.confirm(t("payments.confirm_amount", {
      amount: formatted, remainder: money(remaining - total, payment.currency),
      subject: orderNumber(payment) ?? payment.external_payment_id ?? payment.id,
    }))) return;
    send("refund", {
      amount: total / 100,
      expected_refunded_minor: Math.round(payment.refunded_amount * 100),
      ...(multiple && { line_amounts_minor: amounts }),
      ...(reason.trim() && { reason: reason.trim() }),
    });
  };
  return <Card title={t("payments.refund_request")}>
    <div style={{ display: "grid", gap: 12, maxWidth: 620 }}>
      {missing && <span>{t("payments.receipt_missing")}</span>}
      {(!missing || payment.refunded_amount === 0) && <>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          <label><input type="radio" name="refund-mode" checked={!partial} onChange={() => setPartial(false)} />
            {t("payments.all_remaining", { amount: money(remaining, payment.currency) })}</label>
          <label><input type="radio" name="refund-mode" checked={partial} disabled={missing || remaining < 2}
            onChange={() => setPartial(true)} />{t("payments.partial")}</label>
        </div>
        {multiple ? lines.map((line, index) => line.remaining_minor > 0 && (
          <Field key={index} label={line.description}
            hint={t("payments.line_limit", { amount: money(line.remaining_minor, payment.currency) })}>
            <Input inputMode="decimal" value={parts[index] ?? ""} placeholder="0.00"
              onChange={event => setParts({ ...parts, [index]: event.currentTarget.value })} />
          </Field>
        )) : partial && <Field label={t("payments.refund_amount") + " · " + payment.currency}>
          <Input inputMode="decimal" value={amount} placeholder="0.00"
            onChange={event => setAmount(event.currentTarget.value)} />
        </Field>}
        {partial && !valid && <span>{t("payments.partial_hint", { amount: money(remaining, payment.currency) })}</span>}
        <Field optional label={t("payments.refund_reason")} hint={t("payments.reason_hint")}>
          <Input value={reason} maxLength={300} onChange={event => setReason(event.currentTarget.value)} />
        </Field>
        <Button variant="primary" disabled={!valid} onClick={submit}>
          {valid ? t("payments.return_amount", { amount: formatted }) : t("payments.refund_request")}
        </Button>
      </>}
    </div>
  </Card>;
}

export function PaymentDetail({ id, shopOrder }: { id: string; shopOrder: string | null }) {
  const auth = useAuth();
  const seeEvents = auth.can("payments.events.read");
  const [data, setData] = useState<Overview | null>(null);
  const [events, setEvents] = useState<PaymentEvent[]>([]);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const refresh = () => setRevision(n => n + 1);
  useEffect(() => {
    if (!uuid.test(id) || busy) return;
    let disposed = false;
    let timer: number | undefined;
    async function read() {
      try {
        const snapshot = await apiGet<Overview>(`/payments/${id}/refunds`);
        if (disposed || sending.current) return;
        setLoadingError(null);
        setData(snapshot);
        const pending = snapshot.items.some(item => ["REQUESTED", "SUBMITTED"].includes(item.status));
        if (pending || snapshot.payment.status === "PENDING")
          timer = window.setTimeout(read, 2000);
      } catch (error) {
        if (!disposed) setLoadingError(describeApiError(error));
      }
    }
    void read();
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [id, revision, busy]);
  const last = data?.items[0];
  useEffect(() => {
    if (!seeEvents || !uuid.test(id)) return;
    let disposed = false;
    apiGet<{ items: PaymentEvent[] }>(`/payments/${id}/events`)
      .then(result => { if (!disposed) setEvents(result.items); })
      .catch(() => { if (!disposed) setEvents([]); });
    return () => { disposed = true; };
  }, [id, seeEvents, last?.id, last?.status, data?.payment.status]);
  async function send(action: "cancel" | "refund", body: Record<string, unknown>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setActionError(null);
    try {
      await apiPost(`/payments/${id}/${action}`, body);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      setActionError(t(code === "PAYMENT_REFUND_EXCEEDS_AMOUNT" || code === "PAYMENT_REFUND_IN_PROGRESS"
        ? "payments.balance_changed" : code === "PAYMENT_REQUEST_INVALID"
          ? "payments.check_lines" : "payments.check_result"));
    } finally {
      // Do not enable another submission until a fresh read succeeds.
      setData(null);
      sending.current = false;
      setBusy(false);
      refresh();
    }
  }
  const payment = data?.payment;
  const active = data?.items.find(item => ["REQUESTED", "SUBMITTED", "NEEDS_REVIEW"].includes(item.status));
  const paid = payment && ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(payment.status)
    ? Math.round(payment.amount * 100) : 0;
  const returned = Math.round((payment?.refunded_amount ?? 0) * 100);
  const available = Math.max(0, paid - returned - Math.round((active?.amount ?? 0) * 100));
  const back = payment && payment.subject_type === "order" && payment.metadata?.extension_id === "progressive.shop" &&
    shopOrder && uuid.test(shopOrder) && shopOrder === payment.subject_id;
  return <div style={{ display: "grid", gap: 14 }}>
    <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
      <a href="#/payments">← {t("payments.back_to_list")}</a>
      {back && <a href={`#/shop?order=${shopOrder}`}>{t("payments.back_order")}</a>}
      <Button variant="ghost" disabled={busy} onClick={refresh}>{t("payments.refresh")}</Button>
    </div>
    {actionError && <ErrorPanel message={actionError} />}
    {!uuid.test(id) ? <ErrorPanel message={t("payments.bad_link")} /> :
      loadingError ? <ErrorPanel message={loadingError} /> :
      !data || !payment ? <Spinner /> : <>
        <Card title={orderNumber(payment) ?? payment.description ?? formatTitle(payment)}>
          <div aria-live="polite">
            <Badge tone={active ? "warning" : payment.status === "SUCCEEDED" ? "success" : "neutral"}>
              {t("payments.status_" + payment.status.toLowerCase())}
            </Badge>
            {active && <p>{t("payments." + (active.status === "NEEDS_REVIEW" ? "needs_review_hint" : "processing"),
              { amount: money(Math.round(active.amount * 100), payment.currency) })}</p>}
            <dl style={{ display: "flex", flexWrap: "wrap", gap: 28 }}>
              {([["paid_total", paid], ["returned_total", returned], ["available", available]] as const)
                .map(([label, value]) => <div key={label}>
                  <dt>{t("payments." + label)}</dt>
                  <dd style={{ margin: 0, fontSize: "1.2em", fontWeight: 600 }}>{money(value, payment.currency)}</dd>
                </div>)}
            </dl>
          </div>
          <details>
            <summary>{t("payments.details")}</summary>
            <div>{t("payments.field_created")} · {new Date(payment.created_at).toLocaleString()}</div>
            {payment.paid_at && <div>{t("payments.field_paid")} · {new Date(payment.paid_at).toLocaleString()}</div>}
            <div>{t("payments.field_external_id")} · {payment.external_payment_id ?? "—"}</div>
            <div>{t("payments.field_provider_instance")} · {payment.provider_instance_id}</div>
            <div>{t("payments.field_subject")} · {payment.subject_type}/{payment.subject_id}</div>
            <code>{payment.id}</code>
          </details>
        </Card>
        {busy && <Spinner />}
        {!active && !busy && available > 0 && data.supports_refund && auth.can("payments.refund") &&
          <RefundForm key={returned} data={data} remaining={available} send={send} />}
        {!busy && auth.can("payments.cancel") && ["CREATED","PENDING"].includes(payment.status) &&
          <Button onClick={() => { if (window.confirm(t("payments.cancel_confirm"))) void send("cancel", {}); }}>
            {t("payments.cancel_request")}
          </Button>}
        <Card title={t("payments.refund_intents")}>
          {!data.items.length && <p>{t("payments.refunds_empty")}</p>}
          {data.items.map(item => <div key={item.id} style={{ marginBlock: 10 }}>
            <Badge tone={item.status === "SUCCEEDED" ? "success" : item.status === "FAILED" ? "danger" : "warning"}>
              {t("payments.refund_" + item.status.toLowerCase())}
            </Badge>{" "}
            <strong>{money(Math.round(item.amount * 100), payment.currency)}</strong>
            {" · "}{new Date(item.created_at).toLocaleString()}
            {refundNote(item) && <p>{refundNote(item)}</p>}
          </div>)}
        </Card>
        {seeEvents && events.length > 0 && <details>
          <summary>{t("payments.timeline")}</summary>
          <ol>{events.map(event => <li key={event.id}>
            {t("payments.status_" + event.event_type.toLowerCase())} · {new Date(event.created_at).toLocaleString()}
          </li>)}</ol>
        </details>}
      </>}
  </div>;
}

function formatTitle(payment: PaymentWire) {
  return money(Math.round(payment.amount * 100), payment.currency);
}
