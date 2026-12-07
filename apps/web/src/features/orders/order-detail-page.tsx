import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { toast } from 'sonner'
import { ErrorState, StaleDataNotice } from '@/components/page-states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorCode, type OrderDetailDto, type PaymentOutcome } from '@orders/shared'
import { api, ApiError } from '@/lib/api'
import { errorToast } from '@/lib/errors'
import { OrderTotals } from './order-totals'
import { RefundPanel } from './refund-panel'
import { StatusBadge } from './status-badge'

export function OrderDetailPage() {
  const { id = '' } = useParams()
  const queryClient = useQueryClient()
  const { data: order, error, refetch } = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.order(id),
    // Poll while something can still change in the background (expiry, refund),
    // every second once the payment window has closed and the expiry is due.
    refetchInterval: (q) => {
      const o = q.state.data
      if (!o) return false
      if (isUnpaid(o)) return Date.now() >= Date.parse(o.expiresAt) ? 1_000 : 3_000
      return o.paymentStatus === 'refund_pending' ? 3_000 : false
    },
  })

  // The server decides expiry, whether or not this page is open; the page only
  // stops offering payment at the deadline and asks the server straight away.
  const unpaid = order !== undefined && isUnpaid(order)
  const now = useNow(unpaid)
  const windowClosed = unpaid && now >= Date.parse(order.expiresAt)
  useEffect(() => {
    if (windowClosed) void refetch()
  }, [windowClosed, refetch])

  const onDone = (o: Awaited<ReturnType<typeof api.order>>) => queryClient.setQueryData(['order', id], o)

  // One idempotency key per payment attempt: a double click, or a retry after the
  // response was lost, reuses it, so the server replays the attempt instead of
  // recording a second one. Once the server has answered, the next click is a new attempt.
  const attempt = useRef<{ outcome: PaymentOutcome; key: string } | null>(null)
  const pay = useMutation({
    mutationFn: (outcome: PaymentOutcome) => {
      if (attempt.current?.outcome !== outcome) attempt.current = { outcome, key: crypto.randomUUID() }
      return api.pay(id, { outcome }, attempt.current.key)
    },
    onSuccess: (o) => {
      onDone(o)
      if (o.paymentStatus === 'paid') {
        toast.success('Payment received: your order is confirmed')
      } else {
        toast.error('Payment declined', {
          description: 'Nothing was charged. You can try again before the payment window closes.',
        })
      }
    },
    onError: (e) => {
      toast.error(...errorToast(e))
      // The order changed under us (paid elsewhere, or expired): show its real state.
      if (e instanceof ApiError && e.status === 409) void refetch()
    },
    onSettled: (_data, error) => {
      // Keep the key only when the request may not have reached the server.
      if (!error || error instanceof ApiError) attempt.current = null
    },
  })

  if (!order) {
    if (!error) return <OrderSkeleton />
    const notFound = error instanceof ApiError && error.code === ErrorCode.ORDER_NOT_FOUND
    return (
      <ErrorState error={error} onRetry={notFound ? undefined : refetch}>
        <Button asChild variant={notFound ? 'outline' : 'ghost'}>
          <Link to="/orders">See all orders</Link>
        </Button>
      </ErrorState>
    )
  }

  return (
    <div className="space-y-4">
      {error && <StaleDataNotice error={error} />}
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {order.number}
              <StatusBadge status={order.status} />
              <StatusBadge status={order.paymentStatus} />
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              {order.customerEmail} · delivery {order.deliveryCountry} ·{' '}
              {new Date(order.createdAt).toLocaleString()}
            </p>
          </CardHeader>
          <CardContent>
            <OrderTotals order={order} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {windowClosed && (
              <p className="text-sm text-muted-foreground">Payment window closed. Cancelling the order…</p>
            )}
            {!windowClosed && order.availableActions.includes('pay') && (
              <>
                <PaymentCountdown expiresAt={order.expiresAt} now={now} />
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <Button disabled={pay.isPending} onClick={() => pay.mutate('success')}>
                    {pay.isPending && pay.variables === 'success' ? 'Paying…' : 'Pay (simulate success)'}
                  </Button>
                  <Button variant="outline" disabled={pay.isPending} onClick={() => pay.mutate('failure')}>
                    {pay.isPending && pay.variables === 'failure' ? 'Paying…' : 'Pay (simulate failure)'}
                  </Button>
                </div>
              </>
            )}
            <RefundPanel order={order} onUpdated={onDone} refetch={refetch} />
            {order.paymentStatus === 'expired' && (
              <p className="text-sm text-muted-foreground">
                Not paid in time: the order was cancelled and its items and coupon were released.
              </p>
            )}
            {order.availableActions.length === 0 && !windowClosed && !explained(order.paymentStatus) && (
              <p className="text-sm text-muted-foreground">No actions available.</p>
            )}
            {order.paymentAttempts.length > 0 && (
              <ul className="text-xs text-muted-foreground">
                {order.paymentAttempts.map((a) => (
                  <li key={a.id}>
                    {new Date(a.createdAt).toLocaleTimeString()}: payment {a.outcome}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

/** The page's shape while the order loads. */
function OrderSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[2fr_1fr]" aria-label="Loading order">
      <Skeleton className="h-80" />
      <Skeleton className="h-40" />
    </div>
  )
}

/** Statuses the actions card explains, so it need not say "No actions available". */
const explained = (status: OrderDetailDto['paymentStatus']) =>
  status === 'expired' || status === 'refund_pending' || status === 'refunded'

const isUnpaid = (order: OrderDetailDto) => order.paymentStatus === 'pending' || order.paymentStatus === 'failed'

/** The current time, updated every second while `ticking`. */
function useNow(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!ticking) return
    const t = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(t)
  }, [ticking])
  return now
}

/** Display only: the server decides expiry, independent of this page being open. */
function PaymentCountdown({ expiresAt, now }: { expiresAt: string; now: number }) {
  const left = Math.max(0, new Date(expiresAt).getTime() - now)
  const mm = Math.floor(left / 60_000)
  const ss = String(Math.floor((left % 60_000) / 1_000)).padStart(2, '0')
  return <p className="text-sm">Pay within {mm}:{ss}</p>
}
