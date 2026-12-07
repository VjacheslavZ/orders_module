import { COUNTRY_CURRENCY, vatOn, type Country, type CreateOrderInput, type QuoteDto } from '@orders/shared'
import { useMutation } from '@tanstack/react-query'
import { InfoIcon, ShoppingBasketIcon, Trash2Icon } from 'lucide-react'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { EmptyState } from '@/components/page-states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCart } from '@/features/cart/cart-context'
import { useProducts } from '@/features/catalog/use-products'
import { OrderTotals } from '@/features/orders/order-totals'
import { api } from '@/lib/api'
import { COUNTRY_NAME } from '@/lib/countries'
import { errorToast, fieldError } from '@/lib/errors'
import { formatMoney, formatPercent } from '@/lib/money'

export function CheckoutPage() {
  const cart = useCart()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [couponCode, setCouponCode] = useState('')
  // The basket shows prices for the shop's delivery country; the order is priced for the
  // customer's account. The country the basket showed when the order was reviewed:
  const [reviewedFor, setReviewedFor] = useState<Country | null>(null)
  const { data: products } = useProducts(cart.country)
  const productById = new Map(products?.map((p) => [p.id, p]))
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
    onSuccess: (q) => {
      // A customer from another country: the server has already priced the order for them;
      // switch the shop to their country so the basket shows the same prices.
      if (q.deliveryCountry !== cart.country) cart.setCountry(q.deliveryCountry)
      requestAnimationFrame(() => summary.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
    },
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
    setReviewedFor(cart.country)
    quote.mutate(input())
  }

  // Estimated line price including VAT, for the shop's delivery country. VAT is rounded per
  // line, as the order is; a coupon is applied only when the order is reviewed.
  const lineGross = (productId: string, quantity: number) => {
    const product = productById.get(productId)
    if (product?.unitPriceNet == null) return null
    const net = product.unitPriceNet * quantity
    return net + vatOn(net, product.vatRateBps)
  }
  const currency = COUNTRY_CURRENCY[cart.country]
  const amounts = cart.lines.map((l) => lineGross(l.productId, l.quantity))
  const estimate = amounts.every((a) => a !== null) ? amounts.reduce((sum, a) => sum + a, 0) : null

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Basket</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {cart.lines.map((l, i) => {
            const lineProblem = problem(`items.${i}.productId`) ?? problem(`items.${i}.quantity`)
            const amount = amounts[i]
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
                    {amount !== null
                      ? formatMoney(amount, currency)
                      : products && <span className="text-muted-foreground">Not sold in {currency}</span>}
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
          {estimate !== null && (
            <div className="flex justify-between border-t pt-3 text-sm">
              <span>Estimated total, before any coupon</span>
              <span className="font-medium">{formatMoney(estimate, currency)}</span>
            </div>
          )}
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
            {reviewedFor && <RecalculatedNote quote={reviewed.quote} shownFor={reviewedFor} />}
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

/**
 * Says so when the order was priced for another country or currency than the basket showed:
 * the customer's account decides both (deliveryCountry, orderCurrency).
 */
function RecalculatedNote({ quote, shownFor }: { quote: QuoteDto; shownFor: Country }) {
  if (quote.deliveryCountry === shownFor && quote.currency === COUNTRY_CURRENCY[shownFor]) return null
  return (
    <p role="status" className="flex gap-2 rounded-md bg-muted p-3 text-sm">
      <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        Prices recalculated for your account: delivery to {COUNTRY_NAME[quote.deliveryCountry]}, in{' '}
        {quote.currency}, with {formatPercent(quote.vatRateBps)} VAT.
      </span>
    </p>
  )
}

function FieldProblem({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="text-xs text-destructive">
      {children}
    </p>
  )
}
