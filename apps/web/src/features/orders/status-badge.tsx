import type { OrderStatus, PaymentStatus } from '@orders/shared'
import { Badge } from '@/components/ui/badge'

const variant = (status: OrderStatus | PaymentStatus) => {
  switch (status) {
    case 'paid':
    case 'confirmed':
      return 'default' as const
    case 'failed':
    case 'expired':
    case 'cancelled':
    case 'refund_failed':
      return 'destructive' as const
    default:
      return 'secondary' as const
  }
}

export const StatusBadge = ({ status }: { status: OrderStatus | PaymentStatus }) => (
  <Badge variant={variant(status)}>{status.replace('_', ' ')}</Badge>
)
