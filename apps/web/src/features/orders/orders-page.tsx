import { useQuery } from '@tanstack/react-query'
import { ReceiptTextIcon, SearchXIcon } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { EmptyState, ErrorState, StaleDataNotice } from '@/components/page-states'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api } from '@/lib/api'
import { formatMoney } from '@/lib/money'
import { StatusBadge } from './status-badge'

export function OrdersPage() {
  const [params, setParams] = useSearchParams()
  const email = params.get('email') ?? ''
  const filterBy = (value: string) => {
    const next = value.trim()
    if (next !== email) setParams(next ? { email: next } : {})
  }
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['orders', email],
    queryFn: () => api.orders(email || undefined),
    refetchInterval: 5_000,
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Orders</h1>
        {/* Applies on Enter (the phone keyboard's search key) and when the field loses focus. */}
        <form
          role="search"
          className="w-full sm:max-w-xs"
          onSubmit={(e) => {
            e.preventDefault()
            filterBy(new FormData(e.currentTarget).get('email')?.toString() ?? '')
          }}
        >
          <Input
            // Remounts with the URL, so "Clear filter" empties the field too.
            key={email}
            name="email"
            type="search"
            enterKeyHint="search"
            placeholder="Filter by email"
            aria-label="Filter by email"
            defaultValue={email}
            onBlur={(e) => filterBy(e.target.value)}
          />
        </form>
      </div>
      {error && (data ? <StaleDataNotice error={error} /> : <ErrorState error={error} onRetry={refetch} />)}
      {isLoading && (
        <div className="space-y-2" aria-label="Loading orders">
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-12" />)}
        </div>
      )}
      {data?.items.length === 0 &&
        (email ? (
          <EmptyState icon={<SearchXIcon />} title="No orders for this email" description={email}>
            <Button variant="outline" onClick={() => setParams({})}>Clear filter</Button>
          </EmptyState>
        ) : (
          <EmptyState
            icon={<ReceiptTextIcon />}
            title="No orders yet"
            description="Orders appear here once they are placed."
          >
            <Button asChild variant="outline">
              <Link to="/">Go to the shop</Link>
            </Button>
          </EmptyState>
        ))}

      {/* Table on wide screens, cards on phones. */}
      <div className={data?.items.length ? 'hidden md:block' : 'hidden'}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Order</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Payment</TableHead>
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.items.map((o) => (
              <TableRow key={o.id}>
                <TableCell>
                  <Link className="underline" to={`/orders/${o.id}`}>{o.number}</Link>
                </TableCell>
                <TableCell>{o.customerEmail}</TableCell>
                <TableCell><StatusBadge status={o.status} /></TableCell>
                <TableCell><StatusBadge status={o.paymentStatus} /></TableCell>
                <TableCell className="text-right">{formatMoney(o.total, o.currency)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="space-y-2 md:hidden">
        {data?.items.map((o) => (
          <Link key={o.id} to={`/orders/${o.id}`} className="block">
            <Card>
              <CardContent className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium">{o.number}</div>
                  <div className="text-xs text-muted-foreground">{o.customerEmail}</div>
                </div>
                <div className="space-y-1 text-right">
                  <div>{formatMoney(o.total, o.currency)}</div>
                  <StatusBadge status={o.paymentStatus} />
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
