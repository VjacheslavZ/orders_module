import type { CreateOrderInput } from '@orders/shared'
import { useMutation } from '@tanstack/react-query'
import { Trash2Icon } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCart } from '@/features/cart/cart-context'
import { OrderTotals } from '@/features/orders/order-totals'
import { api } from '@/lib/api'
import { formatMoney } from '@/lib/money'

export function CheckoutPage() {
  const cart = useCart()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [couponCode, setCouponCode] = useState('')
  // One idempotency key per distinct order: a double click, a network retry or reviewing the
  // same basket again reuses it, so they cannot create two orders. A changed basket gets a new key.
  const keyed = useRef<{ input: string; key: string } | null>(null)
  const idempotencyKeyFor = (order: CreateOrderInput) => {
    const json = JSON.stringify(order)
    if (keyed.current?.input !== json) keyed.current = { input: json, key: crypto.randomUUID() }
    return keyed.current.key
  }

  const input = (): CreateOrderInput => ({
    email,
    couponCode: couponCode || undefined,
    items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
  })

  const quote = useMutation({ mutationFn: api.quote, onError: (e) => toast.error(e.message) })
  const create = useMutation({
    mutationFn: (order: CreateOrderInput) => api.createOrder(order, idempotencyKeyFor(order)),
    onSuccess: (order) => {
      cart.clear()
      navigate(`/orders/${order.id}`)
    },
    onError: (e) => toast.error(e.message),
  })

  if (cart.lines.length === 0) return <p>Your basket is empty.</p>

  // The summary is shown, and the order placed, only for exactly what was reviewed: any edit to
  // the basket, email or coupon hides it until the customer reviews again.
  const reviewed =
    quote.data && quote.variables && JSON.stringify(quote.variables) === JSON.stringify(input())
      ? { quote: quote.data, input: quote.variables }
      : null

  const onReview = (e: FormEvent) => {
    e.preventDefault()
    quote.mutate(input())
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Basket</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {cart.lines.map((l) => (
            <div key={l.productId} className="flex items-center justify-between gap-2">
              <span className="truncate">{l.name}</span>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={0}
                  className="w-20"
                  value={l.quantity}
                  onChange={(e) => cart.setQuantity(l.productId, Number(e.target.value))}
                />
                <span className="w-24 text-right text-sm">
                  {formatMoney(l.unitPriceNet * l.quantity, cart.currency)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${l.name}`}
                  title="Remove"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => cart.remove(l.productId)}
                >
                  <Trash2Icon />
                </Button>
              </div>
            </div>
          ))}
          <form onSubmit={onReview} className="space-y-3 pt-4">
            <div className="space-y-1">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="coupon">Coupon (optional)</Label>
              <Input id="coupon" value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} />
            </div>
            <Button type="submit" variant="outline" disabled={quote.isPending}>
              Review order
            </Button>
          </form>
        </CardContent>
      </Card>

      {reviewed && (
        <Card>
          <CardHeader>
            <CardTitle>Order summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <OrderTotals order={reviewed.quote} />
            <Button className="w-full" disabled={create.isPending} onClick={() => create.mutate(reviewed.input)}>
              Place order
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
