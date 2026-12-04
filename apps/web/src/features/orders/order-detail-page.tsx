import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { api } from '@/lib/api'
import { OrderTotals } from './order-totals'
import { StatusBadge } from './status-badge'

export function OrderDetailPage() {
  const { id = '' } = useParams()
  const queryClient = useQueryClient()
  const { data: order, error } = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.order(id),
    // Poll while something can still change in the background (expiry, refund).
    refetchInterval: (q) =>
      q.state.data && ['pending', 'failed', 'refund_pending'].includes(q.state.data.paymentStatus)
        ? 3_000
        : false,
  })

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
          {order.availableActions.includes('pay') && (
            <>
              <PaymentCountdown expiresAt={order.expiresAt} />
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
          {order.availableActions.length === 0 && (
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

/** Display only: the server decides expiry, independent of this page being open. */
function PaymentCountdown({ expiresAt }: { expiresAt: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(t)
  }, [])
  const left = Math.max(0, new Date(expiresAt).getTime() - now)
  const mm = Math.floor(left / 60_000)
  const ss = String(Math.floor((left % 60_000) / 1_000)).padStart(2, '0')
  return <p className="text-sm">Pay within {mm}:{ss}</p>
}
