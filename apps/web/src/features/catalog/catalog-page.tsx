import { useQuery } from '@tanstack/react-query'
import { PackageOpenIcon } from 'lucide-react'
import { EmptyState, ErrorState } from '@/components/page-states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useCart } from '@/features/cart/cart-context'
import { api } from '@/lib/api'
import { formatMoney } from '@/lib/money'

export function CatalogPage() {
  const cart = useCart()
  const { data: products, isLoading, error, refetch } = useQuery({
    queryKey: ['products', cart.currency],
    queryFn: () => api.products(cart.currency),
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Products</h1>
        <div className="flex gap-1">
          {(['GBP', 'EUR'] as const).map((c) => (
            <Button
              key={c}
              size="sm"
              variant={cart.currency === c ? 'default' : 'outline'}
              onClick={() => cart.setCurrency(c)}
            >
              {c === 'GBP' ? 'UK · GBP' : 'Ireland · EUR'}
            </Button>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">Prices exclude VAT. VAT is added at checkout.</p>

      {error && !products && <ErrorState error={error} onRetry={refetch} />}
      {products?.length === 0 && (
        <EmptyState
          icon={<PackageOpenIcon />}
          title="No products for sale"
          description="Nothing is on sale right now. Please check back later."
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {isLoading &&
          Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-44" aria-hidden />)}
        {products?.map((p) => (
          <Card key={p.id} className="flex flex-col">
            <CardHeader>
              <CardTitle>{p.name}</CardTitle>
              <CardDescription>{p.shortDescription}</CardDescription>
            </CardHeader>
            <CardContent className="mt-auto flex items-center gap-2">
              {p.category && <Badge variant="secondary">{p.category}</Badge>}
              {!p.available && <Badge variant="outline">Unavailable</Badge>}
            </CardContent>
            <CardFooter className="flex items-center justify-between">
              <span className="font-medium">
                {p.unitPriceNet === null ? '—' : formatMoney(p.unitPriceNet, p.currency)}
              </span>
              <Button
                size="sm"
                disabled={!p.available || p.unitPriceNet === null}
                onClick={() =>
                  cart.add({ productId: p.id, name: p.name, unitPriceNet: p.unitPriceNet! })
                }
              >
                Add to basket
              </Button>
            </CardFooter>
          </Card>
        ))}
      </div>
    </div>
  )
}
