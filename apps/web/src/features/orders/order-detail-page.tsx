import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { OrderDetailDto } from '@orders/shared'
import { api } from '@/lib/api'
import { OrderTotals } from './order-totals'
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
  const pay = useMutation({
    mutationFn: (outcome: 'success' | 'failure') => api.pay(id, { outcome }, crypto.randomUUID()),
    onSuccess: onDone,
    onError: (e) => toast.error(e.message),
  })
  const refund = useMutation({
    mutationFn: () => api.refund(id),
    onSuccess: onDone,
    onError: (e) => toast.error(e.message),
  })

  if (error) return <p className="text-destructive">{error.message}</p>
  if (!order) return <p className="text-muted-foreground">Loading…</p>

  return (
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
              <div className="flex flex-wrap gap-2">
                <Button disabled={pay.isPending} onClick={() => pay.mutate('success')}>
                  Pay (simulate success)
                </Button>
                <Button variant="outline" disabled={pay.isPending} onClick={() => pay.mutate('failure')}>
                  Pay (simulate failure)
                </Button>
              </div>
            </>
          )}
          {order.availableActions.includes('refund') && (
            <Button variant="destructive" disabled={refund.isPending} onClick={() => refund.mutate()}>
              Request full refund
            </Button>
          )}
          {order.paymentStatus === 'expired' && (
            <p className="text-sm text-muted-foreground">
              Not paid in time: the order was cancelled and its items and coupon were released.
            </p>
          )}
          {order.availableActions.length === 0 && !windowClosed && order.paymentStatus !== 'expired' && (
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
  )
}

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
