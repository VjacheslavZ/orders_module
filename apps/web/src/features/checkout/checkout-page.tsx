import type { CreateOrderInput } from '@orders/shared'
import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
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
  // One key per checkout attempt: a double click or network retry cannot create two orders.
  const [idempotencyKey] = useState(() => crypto.randomUUID())

  const input = (): CreateOrderInput => ({
    email,
    couponCode: couponCode || undefined,
    items: cart.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })),
  })

  const quote = useMutation({ mutationFn: api.quote, onError: (e) => toast.error(e.message) })
  const create = useMutation({
    mutationFn: () => api.createOrder(input(), idempotencyKey),
    onSuccess: (order) => {
      cart.clear()
      navigate(`/orders/${order.id}`)
    },
    onError: (e) => toast.error(e.message),
  })

  if (cart.lines.length === 0) return <p>Your basket is empty.</p>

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

      {quote.data && (
        <Card>
          <CardHeader>
            <CardTitle>Order summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <OrderTotals order={quote.data} />
            <Button className="w-full" disabled={create.isPending} onClick={() => create.mutate()}>
              Place order
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
