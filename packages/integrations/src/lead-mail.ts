import { escapeHtmlString as esc } from "@pcms/core";
import { MAIL_LOGO } from "./mail-logo.js";

type Locale = "ru" | "en";
type Pair = readonly [string, string];
export interface LeadMailData {
  readonly name?: string | null;
  readonly email?: string | null;
  readonly phone?: string | null;
  readonly summary?: string;
  readonly presentation?: string;
  readonly classification?: string | null;
  readonly status?: string;
  readonly source_type?: string;
  readonly created_at?: string;
  readonly attribution?: {
    readonly landing_path?: string | null;
    readonly referrer_host?: string | null;
    readonly utm_source?: string | null;
    readonly utm_medium?: string | null;
    readonly utm_campaign?: string | null;
    readonly utm_content?: string | null;
    readonly utm_term?: string | null;
  } | null;
  readonly details?: {
    readonly title: string;
    readonly path?: string | null;
    readonly outcome?: string | null;
    readonly score?: number | null;
    readonly answers: readonly { label: string; value: string | boolean }[];
  } | null;
}

const font = "Arial,Helvetica,sans-serif";
const table = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';

export function notificationFrame(locale: Locale, site: string, cards: string): string {
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#eff3f7;font-family:${font};color:#142a3e">
<table ${table} bgcolor="#eff3f7"><tr><td align="center" style="padding:24px 10px">
<table ${table} style="max-width:600px;table-layout:fixed">
<tr><td bgcolor="#112b40" style="padding:20px 24px;border-radius:16px 16px 0 0;border-bottom:3px solid #21c9c3">
<table ${table}><tr>
<td width="52"><img src="${MAIL_LOGO}" width="40" height="39" alt="PCMS" style="display:block;border:0;color:white"></td>
<td style="font:700 19px/1.4 ${font};color:#fff;overflow-wrap:anywhere">${esc(site)}
<div style="font:13px/1.5 ${font};color:#bfd4e4">${locale === "ru" ? "Уведомления сайта" : "Site notifications"}</div></td>
</tr></table></td></tr>
${cards}
<tr><td align="center" style="font:12px/1.6 ${font};color:#52697b;padding:6px 12px">Progressive CMS &nbsp;·&nbsp; ${locale === "ru" ? "Служебное уведомление" : "Administrative notification"}</td></tr>
</table></td></tr></table></body></html>`;
}

function leadUrl(origin: string | null | undefined, id: string): string {
  if (!origin || !id) return "";
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    return `${url.origin}/admin/#/interactions/leads?lead=${encodeURIComponent(id)}`;
  } catch {
    return "";
  }
}

export function renderLeadCard(
  lead: LeadMailData,
  id: string,
  origin: string | null | undefined,
  locale: Locale,
) {
  const ru = locale === "ru";
  const quiz = lead.source_type === "QUIZ_RUN";
  const details = lead.details;
  const kind = quiz ? (ru ? "Квиз" : "Quiz") : ru ? "Форма" : "Form";
  const source = details?.title || kind;
  const title = `${ru ? "Новый лид" : "New lead"} — ${source}`.replace(/[\r\n]+/g, " ");
  const url = leadUrl(origin, id);
  const open = ru ? "Открыть лид в админке" : "Open lead in Admin";
  const when = lead.created_at?.replace("T", " ").slice(0, 16);
  const contacts: Pair[] = [];
  const answers: Pair[] = [];
  const context: Pair[] = [];
  function add(rows: Pair[], label: string, value?: string | null) {
    if (value?.trim()) rows.push([label, value.trim()]);
  }
  add(contacts, ru ? "Имя" : "Name", lead.name);
  add(contacts, ru ? "Телефон" : "Phone", lead.phone);
  add(contacts, "Email", lead.email);
  const summary = lead.summary?.trim();
  if (
    summary &&
    (!details || !/^(Form ".*"|Quiz \(outcome: .*\))$/.test(summary)) &&
    !details?.answers.some((a) => a.value === summary)
  ) {
    add(answers, ru ? "Сообщение" : "Message", summary);
  }
  for (const { label, value } of details?.answers ?? []) {
    add(
      answers,
      label,
      typeof value === "boolean" ? (ru ? (value ? "Да" : "Нет") : value ? "Yes" : "No") : value,
    );
  }
  if (!details) add(answers, ru ? "Данные заявки" : "Submission", lead.presentation);
  add(answers, ru ? "Результат" : "Result", details?.outcome);
  if (details?.score != null) add(answers, ru ? "Баллы" : "Score", String(details.score));
  add(context, ru ? "Категория" : "Category", lead.classification);
  const statuses: Record<string, string> = ru
    ? {
        NEW: "Новый",
        VIEWED: "Просмотрен",
        PROCESSED: "Обработан",
        ARCHIVED: "В архиве",
        SPAM: "Спам",
      }
    : { NEW: "New", VIEWED: "Viewed", PROCESSED: "Processed", ARCHIVED: "Archived", SPAM: "Spam" };
  if (lead.status) add(context, ru ? "Статус" : "Status", statuses[lead.status] ?? lead.status);
  const attr = lead.attribution;
  add(context, ru ? "Страница" : "Source", details?.path);
  if (attr?.landing_path !== details?.path)
    add(context, ru ? "Страница входа" : "Landing page", attr?.landing_path);
  add(context, ru ? "Переход с сайта" : "Referrer", attr?.referrer_host);
  for (const key of [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term",
  ] as const) {
    add(context, key, attr?.[key]);
  }
  const lines = [title, when ? `${when} UTC` : ""];
  const section = (heading: string, rows: Pair[]) => {
    if (!rows.length) return "";
    lines.push("", heading);
    const content = rows
      .map(([label, value]) => {
        lines.push(`${label}: ${value}`);
        const link =
          rows === contacts && label === "Email" && /^[^\s@?&#]+@[^\s@?&#]+$/.test(value)
            ? `mailto:${value}`
            : rows === contacts &&
                (label === "Телефон" || label === "Phone") &&
                /^\+?[\d ().-]+$/.test(value)
              ? `tel:${value.replace(/[^+\d]/g, "")}`
              : "";
        const text = esc(value).replace(/\r\n?|\n/g, "<br>");
        return `<tr><td style="padding:6px 10px 6px 0;vertical-align:top;width:31%;color:#536d80;font:14px/1.5 ${font};overflow-wrap:anywhere">${esc(label)}</td>
<td style="padding:6px 0;vertical-align:top;font:15px/1.5 ${font};color:#142a3e;word-break:break-word;overflow-wrap:anywhere">${link ? `<a style="color:#075fad" href="${esc(link)}">${text}</a>` : text}</td></tr>`;
      })
      .join("");
    return `<div style="border-top:1px solid #dde7ee;margin-top:18px;padding:16px 0 4px;color:#0a6668;font:700 13px/1.4 ${font};letter-spacing:0.8px;text-transform:uppercase">${heading}</div>
<table ${table} style="table-layout:fixed">${content}</table>`;
  };
  const card = `<tr><td style="padding-bottom:14px"><table ${table} style="table-layout:fixed">
<tr><td bgcolor="#ffffff" style="padding:24px;border-radius:0 0 16px 16px;overflow-wrap:anywhere">
<div style="font:600 13px/1.6 ${font};color:#08736e">${ru ? "Новый лид" : "New lead"} &nbsp;·&nbsp; ${kind}${when ? ` &nbsp;·&nbsp; ${esc(when)} UTC` : ""}</div>
<h1 style="font:700 24px/1.3 ${font};color:#112b40;margin:7px 0 0">${esc(source)}</h1>
${section(ru ? "Контакты" : "Contact", contacts)}
${section(quiz ? (ru ? "Ответы на квиз" : "Quiz answers") : ru ? "Заявка" : "Inquiry", answers)}
${section(ru ? "О лиде" : "Lead details", context)}
${url ? `<div style="padding:22px 0 4px"><a style="display:inline-block;background:#075fad;border-radius:9px;color:#fff;text-decoration:none;font:700 15px/1.4 ${font};padding:13px 20px" href="${esc(url)}">${open} &nbsp;→</a></div>` : ""}
<div style="margin-top:16px;font:12px/1.6 ${font};color:#63788a;overflow-wrap:anywhere">ID · ${esc(id)}</div>
</td></tr></table></td></tr>`;
  if (url) lines.push("", `${open}: ${url}`);
  lines.push(`ID: ${id}`);
  return { title, html: card, text: lines.join("\n") };
}
