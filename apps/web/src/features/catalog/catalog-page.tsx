import { PackageOpenIcon } from 'lucide-react'
import { EmptyState, ErrorState } from '@/components/page-states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useCart } from '@/features/cart/cart-context'
import { useProducts } from '@/features/catalog/use-products'
import { COUNTRIES, COUNTRY_NAME } from '@/lib/countries'
import { formatMoney } from '@/lib/money'

export function CatalogPage() {
  const cart = useCart()
  const { data: products, isLoading, error, refetch } = useProducts(cart.country)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Products</h1>
        <div role="group" aria-labelledby="delivery-country" className="flex items-center gap-2">
          <span id="delivery-country" className="text-sm text-muted-foreground">
            Delivery country:
          </span>
          <div className="flex gap-1">
            {COUNTRIES.map((c) => (
              <Button
                key={c}
                size="sm"
                variant={cart.country === c ? 'default' : 'outline'}
                aria-pressed={cart.country === c}
                title={COUNTRY_NAME[c]}
                onClick={() => cart.setCountry(c)}
              >
                {c}
              </Button>
            ))}
          </div>
        </div>
      </div>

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
              {p.unitPriceGross === null ? (
                <span className="text-sm text-muted-foreground">Not sold in {p.currency}</span>
              ) : (
                <span className="font-medium">{formatMoney(p.unitPriceGross, p.currency)}</span>
              )}
              <Button
                size="sm"
                disabled={!p.available || p.unitPriceGross === null}
                onClick={() => cart.add({ productId: p.id, name: p.name })}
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
