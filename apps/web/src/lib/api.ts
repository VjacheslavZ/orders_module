import {
  IDEMPOTENCY_KEY_HEADER,
  type ApiErrorBody,
  type ApiErrorDetail,
  type CreateOrderInput,
  type Currency,
  type OrderDetailDto,
  type OrderSummaryDto,
  type Page,
  type PayOrderInput,
  type ProductDto,
  type QuoteDto,
} from '@orders/shared'

/** A failed API call. Branch on `code` (see ErrorCode in @orders/shared), not on `message`. */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: ApiErrorDetail[]

  constructor(status: number, body: Partial<ApiErrorBody> | null) {
    super(body?.message ?? `Request failed (${status})`)
    this.status = status
    this.code = body?.code ?? 'UNKNOWN'
    this.details = body?.details ?? []
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(response.status, body as Partial<ApiErrorBody> | null)
  }
  return body as T
}

const post = <T>(path: string, data: unknown, idempotencyKey?: string) =>
  request<T>(path, {
    method: 'POST',
    body: JSON.stringify(data),
    headers: idempotencyKey ? { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey } : {},
  })

export const api = {
  products: (currency: Currency) =>
    request<ProductDto[]>(`/products?currency=${currency}`),
  quote: (input: CreateOrderInput) => post<QuoteDto>('/orders/quote', input),
  createOrder: (input: CreateOrderInput, idempotencyKey: string) =>
    post<OrderDetailDto>('/orders', input, idempotencyKey),
  orders: (email?: string) =>
    request<Page<OrderSummaryDto>>(
      `/orders${email ? `?email=${encodeURIComponent(email)}` : ''}`,
    ),
  order: (id: string) => request<OrderDetailDto>(`/orders/${id}`),
  pay: (id: string, input: PayOrderInput, idempotencyKey: string) =>
    post<OrderDetailDto>(`/orders/${id}/payments`, input, idempotencyKey),
  refund: (id: string) => post<OrderDetailDto>(`/orders/${id}/refund`, {}),
}
