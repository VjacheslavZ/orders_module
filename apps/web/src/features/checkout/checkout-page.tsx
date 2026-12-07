import type { CreateOrderInput } from '@orders/shared'
import { useMutation } from '@tanstack/react-query'
import { ShoppingBasketIcon, Trash2Icon } from 'lucide-react'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { EmptyState } from '@/components/page-states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCart } from '@/features/cart/cart-context'
import { OrderTotals } from '@/features/orders/order-totals'
import { api } from '@/lib/api'
import { errorToast, fieldError } from '@/lib/errors'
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

  // Errors about basket lines name the product: "Keyboard: Only 2 in stock".
  const lineName = (order: CreateOrderInput) => (index: number) =>
    cart.lines.find((l) => l.productId === order.items[index]?.productId)?.name
  const onError = (e: Error, order: CreateOrderInput) => toast.error(...errorToast(e, { lineName: lineName(order) }))

  // On a phone the summary sits below the form, out of sight: bring it, and its Place order
  // button, into view. Where it is already visible ("nearest") nothing moves.
  const summary = useRef<HTMLDivElement>(null)
  const quote = useMutation({
    mutationFn: api.quote,
    onSuccess: () =>
      requestAnimationFrame(() => summary.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })),
    onError,
  })
  const create = useMutation({
    mutationFn: (order: CreateOrderInput) => api.createOrder(order, idempotencyKeyFor(order)),
    onSuccess: (order) => {
      cart.clear()
      navigate(`/orders/${order.id}`)
    },
    onError,
  })

  if (cart.lines.length === 0) {
    return (
      <EmptyState icon={<ShoppingBasketIcon />} title="Your basket is empty" description="Add products from the shop to place an order.">
        <Button asChild variant="outline">
          <Link to="/">Go to the shop</Link>
        </Button>
      </EmptyState>
    )
  }

  // The summary is shown, and the order placed, only for exactly what was reviewed: any edit to
  // the basket, email or coupon hides it until the customer reviews again.
  const current = JSON.stringify(input())
  const isCurrent = (order?: CreateOrderInput) => order !== undefined && JSON.stringify(order) === current
  const reviewed = quote.data && isCurrent(quote.variables) ? { quote: quote.data, input: quote.variables! } : null
  // Problems the server found with the fields, shown next to them until the field is edited.
  const failed = [create, quote].find((m) => m.isError && isCurrent(m.variables))?.error ?? null
  const problem = (path: string) => fieldError(failed, path)

  const onReview = (e: FormEvent) => {
    e.preventDefault()
    create.reset()
    quote.mutate(input())
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Basket</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {cart.lines.map((l, i) => {
            const lineProblem = problem(`items.${i}.productId`) ?? problem(`items.${i}.quantity`)
            return (
              // Phones: the name on its own row, the controls below it. Wider screens: one row.
              <div key={l.productId} className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:flex-nowrap">
                <div className="min-w-0 basis-full sm:flex-1 sm:basis-auto">
                  <div className="break-words">{l.name}</div>
                  {lineProblem && <FieldProblem id={`line-${i}-problem`}>{lineProblem}</FieldProblem>}
                </div>
                <div className="flex flex-1 items-center gap-2 sm:flex-none">
                  <Input
                    type="number"
                    min={0}
                    className="w-20"
                    aria-label={`Quantity of ${l.name}`}
                    aria-invalid={lineProblem ? true : undefined}
                    aria-describedby={lineProblem ? `line-${i}-problem` : undefined}
                    value={l.quantity}
                    onChange={(e) => cart.setQuantity(l.productId, Number(e.target.value))}
                  />
                  <span className="flex-1 text-right text-sm sm:w-24 sm:flex-none">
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
            )
          })}
          <form onSubmit={onReview} className="space-y-3 pt-4">
            <div className="space-y-1">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                required
                aria-invalid={problem('email') ? true : undefined}
                aria-describedby={problem('email') ? 'email-problem' : undefined}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {problem('email') && <FieldProblem id="email-problem">{problem('email')}</FieldProblem>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="coupon">Coupon (optional)</Label>
              <Input
                id="coupon"
                aria-invalid={problem('couponCode') ? true : undefined}
                aria-describedby={problem('couponCode') ? 'coupon-problem' : undefined}
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
              />
              {problem('couponCode') && <FieldProblem id="coupon-problem">{problem('couponCode')}</FieldProblem>}
            </div>
            <Button type="submit" variant="outline" className="w-full sm:w-auto" disabled={quote.isPending}>
              {quote.isPending ? 'Reviewing…' : 'Review order'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {reviewed && (
        <Card ref={summary} className="scroll-mt-4">
          <CardHeader>
            <CardTitle>Order summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <OrderTotals order={reviewed.quote} />
            <Button className="w-full" disabled={create.isPending} onClick={() => create.mutate(reviewed.input)}>
              {create.isPending ? 'Placing order…' : 'Place order'}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function FieldProblem({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="text-xs text-destructive">
      {children}
    </p>
  )
}
