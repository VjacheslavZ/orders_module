import { useMutation } from '@tanstack/react-query'
import { CheckCircle2Icon, Loader2Icon, XCircleIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ErrorCode, type OrderDetailDto, type PaymentStatus } from '@orders/shared'
import { api, ApiError } from '@/lib/api'
import { formatMoney } from '@/lib/money'

type Props = {
  order: OrderDetailDto
  /** The order as the server returned it after the request. */
  onUpdated: (order: OrderDetailDto) => void
  /** Reload the order, when it changed under this page. */
  refetch: () => unknown
}

/**
 * The refund, from the button to the result: ask to confirm, then show it as
 * pending while the worker talks to the payment provider (the page polls), then
 * refunded, or failed with a way to try again.
 */
export function RefundPanel({ order, onUpdated, refetch }: Props) {
  const [confirming, setConfirming] = useState(false)
  const amount = formatMoney(order.total, order.currency)
  useRefundOutcomeToast(order.paymentStatus, amount)

  // No idempotency key needed: the server starts at most one refund per order,
  // and asking again while it is pending just returns the order.
  const refund = useMutation({
    mutationFn: () => api.refund(order.id),
    onSuccess: (o) => {
      setConfirming(false)
      onUpdated(o)
      toast.success('Refund requested', {
        description: `We are refunding ${amount}. This page updates when it is done.`,
      })
    },
    onError: (e) => {
      setConfirming(false)
      toast.error(...refundErrorMessage(e))
      // The order changed under us (refunded already, say): show its real state.
      if (e instanceof ApiError && e.status === 409) void refetch()
    },
  })

  if (order.paymentStatus === 'refund_pending') {
    return (
      <Alert>
        <Loader2Icon className="animate-spin" />
        <AlertTitle>Refund in progress</AlertTitle>
        <AlertDescription>
          Refunding {amount} to the original payment method. This page updates when the payment
          provider confirms.
        </AlertDescription>
      </Alert>
    )
  }

  if (order.paymentStatus === 'refunded') {
    return (
      <Alert>
        <CheckCircle2Icon />
        <AlertTitle>Refunded</AlertTitle>
        <AlertDescription>
          {amount} was refunded
          {order.refundedAt && ` on ${new Date(order.refundedAt).toLocaleString()}`}. A confirmation
          email is on its way.
        </AlertDescription>
      </Alert>
    )
  }

  if (!order.availableActions.includes('refund')) return null

  const failed = order.paymentStatus === 'refund_failed'
  return (
    <div className="space-y-3">
      {failed && (
        <Alert variant="destructive">
          <XCircleIcon />
          <AlertTitle>Refund failed</AlertTitle>
          <AlertDescription>
            The payment provider could not refund this order, so nothing was refunded. You can try
            again.
          </AlertDescription>
        </Alert>
      )}
      {confirming ? (
        <div className="space-y-2 rounded-lg border p-3">
          <p className="text-sm">Refund {amount} to the original payment method? This cannot be undone.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" disabled={refund.isPending} onClick={() => refund.mutate()}>
              {refund.isPending ? 'Requesting…' : `Yes, refund ${amount}`}
            </Button>
            <Button variant="outline" disabled={refund.isPending} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="destructive" onClick={() => setConfirming(true)}>
          {failed ? 'Try the refund again' : 'Request full refund'}
        </Button>
      )}
    </div>
  )
}

/** Tells the customer how a refund ended, if it ended while this page was open. */
function useRefundOutcomeToast(status: PaymentStatus, amount: string) {
  const previous = useRef(status)
  useEffect(() => {
    const was = previous.current
    previous.current = status
    if (was !== 'refund_pending') return
    if (status === 'refunded') {
      toast.success('Refund complete', { description: `${amount} is on its way back to you.` })
    } else if (status === 'refund_failed') {
      toast.error('Refund failed', { description: 'Nothing was refunded. You can try again.' })
    }
  }, [status, amount])
}

/** A toast title and description for a refund request the server did not accept. */
function refundErrorMessage(e: Error): [string, { description: string }?] {
  if (!(e instanceof ApiError)) {
    return ['Could not reach the server', { description: 'Check your connection and try again.' }]
  }
  switch (e.code) {
    case ErrorCode.ORDER_ALREADY_REFUNDED:
      return ['Already refunded', { description: 'This order has already been refunded.' }]
    case ErrorCode.ORDER_NOT_PAID:
      return ['Nothing to refund', { description: 'This order was never paid.' }]
    default:
      return [e.message]
  }
}
