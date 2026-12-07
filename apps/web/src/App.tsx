import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { Layout } from '@/app/layout'
import { NotFoundPage, RouteErrorPage } from '@/app/route-states'
import { CartProvider } from '@/features/cart/cart-context'
import { CatalogPage } from '@/features/catalog/catalog-page'
import { CheckoutPage } from '@/features/checkout/checkout-page'
import { OrderDetailPage } from '@/features/orders/order-detail-page'
import { OrdersPage } from '@/features/orders/orders-page'
import { ApiError } from '@/lib/api'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Retry once when the server or network may recover; a 4xx (e.g. an unknown order) will not.
      retry: (failures, error) => failures < 1 && !(error instanceof ApiError && error.status < 500),
      refetchOnWindowFocus: true,
    },
  },
})

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      {
        // Inside the layout, so a page that crashes keeps the header and navigation.
        errorElement: <RouteErrorPage />,
        children: [
          { path: '/', element: <CatalogPage /> },
          { path: '/checkout', element: <CheckoutPage /> },
          { path: '/orders', element: <OrdersPage /> },
          { path: '/orders/:id', element: <OrderDetailPage /> },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
])

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <CartProvider>
        <RouterProvider router={router} />
      </CartProvider>
    </QueryClientProvider>
  )
}
