import type { OrderLineDto, OrderTotalsDto } from '@orders/shared'
import { Separator } from '@/components/ui/separator'
import { formatMoney, formatPercent } from '@/lib/money'

type Props = { order: OrderTotalsDto & { lines: OrderLineDto[]; couponCode: string | null } }

/** Line items, discount, VAT and total payable. Used by checkout and order detail. */
export function OrderTotals({ order }: Props) {
  const m = (v: number) => formatMoney(v, order.currency)
  return (
    <div className="space-y-2 text-sm">
      {order.lines.map((l) => (
        <div key={l.productId} className="flex justify-between gap-2">
          <span>
            {l.productName} × {l.quantity}
          </span>
          <span>{m(l.lineNet)}</span>
        </div>
      ))}
      <Separator />
      <Row label="Subtotal (ex. VAT)" value={m(order.subtotalNet)} />
      {order.discountTotal > 0 && (
        <Row label={`Discount${order.couponCode ? ` (${order.couponCode})` : ''}`} value={`−${m(order.discountTotal)}`} />
      )}
      <Row label={`VAT ${formatPercent(order.vatRateBps)}`} value={m(order.vatTotal)} />
      <Separator />
      <Row label="Total" value={m(order.total)} strong />
    </div>
  )
}

const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className={`flex justify-between ${strong ? 'text-base font-semibold' : ''}`}>
    <span>{label}</span>
    <span>{value}</span>
  </div>
)
