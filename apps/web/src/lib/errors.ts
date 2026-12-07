import { ErrorCode, type ApiErrorDetail } from '@orders/shared'
import { ApiError } from './api'

/** What to tell the customer about a failed request: a toast or an error state. */
export interface ErrorMessage {
  title: string
  description?: string
}

export interface ErrorContext {
  /** The name of basket line `index`, for errors that point at lines (`items.<index>.…`). */
  lineName?: (index: number) => string | undefined
}

type Describe = (details: string[]) => ErrorMessage

/**
 * One message per code the API sends. `satisfies Record<ErrorCode, …>` makes a code added
 * to @orders/shared without a message here fail the typecheck.
 */
const messages = {
  [ErrorCode.VALIDATION_FAILED]: (details) => ({
    title: 'Please check the form',
    description: details.join('\n') || undefined,
  }),
  [ErrorCode.BAD_REQUEST]: () => ({
    title: 'The server could not read the request',
    description: 'Reload the page and try again.',
  }),
  [ErrorCode.INTERNAL_ERROR]: () => ({
    title: 'Something went wrong on our side',
    description: 'Please try again in a moment.',
  }),

  [ErrorCode.ORDER_NOT_FOUND]: () => ({
    title: 'Order not found',
    description: 'Check the link, or find the order in the orders list.',
  }),

  [ErrorCode.ORDER_ALREADY_PAID]: () => ({
    title: 'This order is already paid',
    description: 'No second payment was taken.',
  }),
  [ErrorCode.ORDER_EXPIRED]: () => ({
    title: 'Too late to pay',
    description: 'The payment window has closed, so the order is cancelled. Nothing was charged.',
  }),
  [ErrorCode.ORDER_NOT_PAID]: () => ({
    title: 'Nothing to refund',
    description: 'This order was never paid.',
  }),
  [ErrorCode.ORDER_ALREADY_REFUNDED]: () => ({
    title: 'Already refunded',
    description: 'This order has already been refunded.',
  }),

  [ErrorCode.CUSTOMER_NOT_FOUND]: () => ({
    title: 'No customer with this email',
    description: 'Check the email address: orders can only be placed by existing customers.',
  }),
  [ErrorCode.PRODUCT_NOT_FOUND]: (details) => ({
    title: 'Some products no longer exist',
    description: [...details, 'Remove them from your basket.'].join('\n'),
  }),
  [ErrorCode.PRODUCT_NOT_SOLD_IN_CURRENCY]: (details) => ({
    title: 'Some products are not sold in this currency',
    description: [...details, 'Remove them from your basket.'].join('\n'),
  }),
  [ErrorCode.OUT_OF_STOCK]: (details) => ({
    title: 'Not enough stock',
    description: [...details, 'Lower the quantity or remove the item.'].join('\n'),
  }),
  [ErrorCode.COUPON_NOT_FOUND]: () => ({
    title: 'Coupon not found',
    description: 'Check the code. A coupon belongs to one customer, so it must match the email.',
  }),
  [ErrorCode.COUPON_EXPIRED]: () => ({
    title: 'Coupon expired',
    description: 'Remove it to order without the discount.',
  }),
  [ErrorCode.COUPON_ALREADY_USED]: () => ({
    title: 'Coupon already used',
    description: 'Each coupon works once. Remove it to order without the discount.',
  }),
  [ErrorCode.COUPON_IN_USE]: () => ({
    title: 'Coupon held by an unpaid order',
    description:
      'Pay that order to use the discount there, or remove the coupon. It is released if that order is not paid in time.',
  }),
  [ErrorCode.COUPON_NOT_APPLICABLE]: () => ({
    title: 'Coupon does not apply',
    description: 'It matches no item in your basket. Remove it to order without a discount.',
  }),

  [ErrorCode.IDEMPOTENCY_KEY_REUSED]: () => ({
    title: 'This request was already used for something else',
    description: 'Reload the page and try again.',
  }),
} satisfies Record<ErrorCode, Describe>

const isKnownCode = (code: string): code is ErrorCode => Object.hasOwn(messages, code)

/** The message for any error a request can end in: an API error, a server that is down, or no network. */
export function describeError(error: Error, context: ErrorContext = {}): ErrorMessage {
  if (!(error instanceof ApiError)) {
    return { title: 'Could not reach the server', description: 'Check your connection and try again.' }
  }
  if (isKnownCode(error.code)) return messages[error.code](error.details.map((d) => detailText(d, context)))
  // No error body: a proxy or gateway answered because the API is down or restarting.
  if (error.status >= 500) {
    return { title: 'The server is not responding', description: 'Please try again in a moment.' }
  }
  return { title: error.message }
}

/** `[title, options]` for `toast.error(...)`. */
export const errorToast = (error: Error, context?: ErrorContext): [string, { description?: string }] => {
  const { title, description } = describeError(error, context)
  return [title, { description }]
}

/** The problem with one field, e.g. `couponCode` or `items.1.productId`, if the error names it. */
export const fieldError = (error: Error | null, path: string) =>
  error instanceof ApiError ? error.details.find((d) => d.path === path)?.message : undefined

const LINE_PATH = /^items\.(\d+)\./

/** "Keyboard: Only 2 in stock" for a line, else the field's own wording. */
function detailText({ path, message }: ApiErrorDetail, { lineName }: ErrorContext) {
  const line = LINE_PATH.exec(path)
  const name = line ? lineName?.(Number(line[1])) : undefined
  if (name) return `${name}: ${message}`
  return path ? `${FIELD_LABELS[path] ?? path}: ${message}` : message
}

const FIELD_LABELS: Record<string, string> = { email: 'Email', couponCode: 'Coupon' }
