import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api } from '@/lib/api'
import { formatMoney } from '@/lib/money'
import { StatusBadge } from './status-badge'

export function OrdersPage() {
  const [params, setParams] = useSearchParams()
  const email = params.get('email') ?? ''
  const { data, isLoading, error } = useQuery({
    queryKey: ['orders', email],
    queryFn: () => api.orders(email || undefined),
    refetchInterval: 5_000,
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Orders</h1>
        <Input
          className="max-w-xs"
          placeholder="Filter by email"
          defaultValue={email}
          onBlur={(e) => setParams(e.target.value ? { email: e.target.value } : {})}
        />
      </div>
      {error && <p className="text-destructive">{error.message}</p>}
      {isLoading && <p className="text-muted-foreground">Loading…</p>}
      {data?.items.length === 0 && <p className="text-muted-foreground">No orders yet.</p>}

      {/* Table on wide screens, cards on phones. */}
      <div className="hidden md:block">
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
