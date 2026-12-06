import {
  formatMoney,
  formatPercent,
  type OrderDetailDto,
} from '@orders/shared';
import type { EmailMessage } from './email.sender.js';

/** An email's content. The recipient is added when it is sent. */
export type EmailContent = Omit<EmailMessage, 'to'>;

/** The part of an order the emails show. */
export type EmailOrder = Pick<
  OrderDetailDto,
  | 'number'
  | 'currency'
  | 'vatRateBps'
  | 'couponCode'
  | 'subtotalNet'
  | 'discountTotal'
  | 'vatTotal'
  | 'total'
  | 'lines'
>;

/** Sent once an order is paid. */
export function orderConfirmationEmail(order: EmailOrder): EmailContent {
  return render(order, {
    subject: `Order ${order.number} confirmed`,
    heading: 'Thank you for your order',
    intro: `We have received your payment, and order ${order.number} is confirmed.`,
    totalLabel: 'Total paid',
  });
}

/** Sent once a full refund has gone through. */
export function refundCompletedEmail(order: EmailOrder): EmailContent {
  return render(order, {
    subject: `Refund for order ${order.number} completed`,
    heading: 'Your refund is complete',
    intro:
      `We have refunded ${formatMoney(order.total, order.currency)} for order ${order.number} ` +
      'to your original payment method. It may take a few days to show on your statement.',
    totalLabel: 'Total refunded',
  });
}

interface Copy {
  subject: string;
  heading: string;
  intro: string;
  totalLabel: string;
}

type Row = [label: string, amount: string];

/**
 * Renders the order as the order page shows it: each line at its net price,
 * then the subtotal, the discount (if any), VAT and the total.
 */
function render(order: EmailOrder, copy: Copy): EmailContent {
  const money = (minor: number) => formatMoney(minor, order.currency);
  const lines: Row[] = order.lines.map((l) => [
    `${l.productName} × ${l.quantity}`,
    money(l.lineNet),
  ]);
  const summary: Row[] = [
    ['Subtotal (ex. VAT)', money(order.subtotalNet)],
    ...(order.discountTotal > 0
      ? [
          [
            order.couponCode ? `Discount (${order.couponCode})` : 'Discount',
            `−${money(order.discountTotal)}`,
          ] satisfies Row,
        ]
      : []),
    [`VAT ${formatPercent(order.vatRateBps)}`, money(order.vatTotal)],
  ];
  const total: Row = [copy.totalLabel, money(order.total)];

  return {
    subject: copy.subject,
    text: renderText(copy, lines, summary, total),
    html: renderHtml(copy, lines, summary, total),
  };
}

function renderText(copy: Copy, lines: Row[], summary: Row[], total: Row) {
  const rows = [...lines, ...summary, total];
  const width =
    Math.max(...rows.map(([label, amount]) => label.length + amount.length)) +
    4;
  const row = ([label, amount]: Row) =>
    label + amount.padStart(width - label.length);
  const rule = '-'.repeat(width);

  return [
    copy.heading,
    '',
    copy.intro,
    '',
    ...lines.map(row),
    rule,
    ...summary.map(row),
    rule,
    row(total),
    '',
  ].join('\n');
}

function renderHtml(copy: Copy, lines: Row[], summary: Row[], total: Row) {
  const cell = 'padding:6px 0;';
  const row = ([label, amount]: Row, style = '') =>
    `<tr><td style="${cell}${style}">${escapeHtml(label)}</td>` +
    `<td align="right" style="${cell}white-space:nowrap;${style}">${escapeHtml(amount)}</td></tr>`;
  const ruled = 'border-top:1px solid #e5e5e5;';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(copy.subject)}</title></head>
<body style="margin:0;padding:24px;background:#f5f5f5;font-family:Arial,Helvetica,sans-serif;color:#171717">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px">
<tr><td style="padding:24px">
<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(copy.heading)}</h1>
<p style="margin:0 0 20px;line-height:1.5">${escapeHtml(copy.intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">
${lines.map((r) => row(r)).join('\n')}
${summary.map((r, i) => row(r, i === 0 ? ruled : '')).join('\n')}
${row(total, `${ruled}font-weight:bold;font-size:16px;`)}
</table>
</td></tr>
</table>
</body>
</html>
`;
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Product names and coupon codes are data: never let them become markup. */
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
