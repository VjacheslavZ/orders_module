import type { OrderLineDto } from '@orders/shared';
import {
  orderConfirmationEmail,
  refundCompletedEmail,
  type EmailOrder,
} from './templates.js';

const line = (
  productName: string,
  quantity: number,
  lineNet: number,
): OrderLineDto => ({
  productId: productName,
  productName,
  category: null,
  quantity,
  unitPriceNet: lineNet / quantity,
  lineNet,
  discount: 0,
  vat: 0,
  lineTotal: 0,
});

/** Priced as in the GB quote test: FURNITURE20 on the desk, 20% VAT. */
const gbOrder: EmailOrder = {
  number: 'ORD-000042',
  currency: 'GBP',
  vatRateBps: 2_000,
  couponCode: 'FURNITURE20',
  subtotalNet: 26_797,
  discountTotal: 5_000,
  vatTotal: 4_360,
  total: 26_157,
  lines: [line('Oak Desk', 1, 24_999), line('Coffee Mug', 2, 1_798)],
};

const ieOrder: EmailOrder = {
  number: 'ORD-000043',
  currency: 'EUR',
  vatRateBps: 2_300,
  couponCode: null,
  subtotalNet: 7_998,
  discountTotal: 0,
  vatTotal: 1_840,
  total: 9_838,
  lines: [line('Table Lamp', 2, 7_998)],
};

/** The visible text of an HTML email, one table row per line. */
const visibleText = (html: string) =>
  html
    .replace(/<head>.*?<\/head>/s, '')
    .replace(/<\/td>\s*<td[^>]*>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

describe('orderConfirmationEmail', () => {
  it('lists the lines, discount, VAT and total paid as the order page does', () => {
    const email = orderConfirmationEmail(gbOrder);

    expect(email.subject).toBe('Order ORD-000042 confirmed');
    expect(email.text).toBe(
      [
        'Thank you for your order',
        '',
        'We have received your payment, and order ORD-000042 is confirmed.',
        '',
        'Oak Desk × 1              £249.99',
        'Coffee Mug × 2             £17.98',
        '---------------------------------',
        'Subtotal (ex. VAT)        £267.97',
        'Discount (FURNITURE20)    −£50.00',
        'VAT 20%                    £43.60',
        '---------------------------------',
        'Total paid                £261.57',
        '',
      ].join('\n'),
    );
  });

  it('shows the same content in the HTML part', () => {
    expect(visibleText(orderConfirmationEmail(gbOrder).html)).toEqual([
      'Thank you for your order',
      'We have received your payment, and order ORD-000042 is confirmed.',
      'Oak Desk × 1 £249.99',
      'Coffee Mug × 2 £17.98',
      'Subtotal (ex. VAT) £267.97',
      'Discount (FURNITURE20) −£50.00',
      'VAT 20% £43.60',
      'Total paid £261.57',
    ]);
  });

  it('has no discount row without a discount, and uses the order currency and VAT rate', () => {
    const { text } = orderConfirmationEmail(ieOrder);

    expect(text.split('\n').slice(4)).toEqual([
      'Table Lamp × 2        €79.98',
      '----------------------------',
      'Subtotal (ex. VAT)    €79.98',
      'VAT 23%               €18.40',
      '----------------------------',
      'Total paid            €98.38',
      '',
    ]);
  });

  it('escapes product names in the HTML part', () => {
    const { html, text } = orderConfirmationEmail({
      ...gbOrder,
      lines: [line('27" Monitor <b>Pro</b> & Stand', 1, 26_797)],
    });

    expect(html).toContain(
      '27&quot; Monitor &lt;b&gt;Pro&lt;/b&gt; &amp; Stand',
    );
    expect(html).not.toContain('<b>Pro</b>');
    expect(text).toContain('27" Monitor <b>Pro</b> & Stand × 1');
  });
});

describe('refundCompletedEmail', () => {
  it('says how much was refunded and lists the order as refunded', () => {
    const email = refundCompletedEmail(gbOrder);

    expect(email.subject).toBe('Refund for order ORD-000042 completed');
    expect(visibleText(email.html)).toEqual([
      'Your refund is complete',
      'We have refunded £261.57 for order ORD-000042 to your original payment method. ' +
        'It may take a few days to show on your statement.',
      'Oak Desk × 1 £249.99',
      'Coffee Mug × 2 £17.98',
      'Subtotal (ex. VAT) £267.97',
      'Discount (FURNITURE20) −£50.00',
      'VAT 20% £43.60',
      'Total refunded £261.57',
    ]);
    expect(email.text).toContain('Total refunded            £261.57');
  });
});
