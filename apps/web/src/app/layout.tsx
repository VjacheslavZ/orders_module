import { NavLink, Outlet } from 'react-router'
import { Toaster } from '@/components/ui/sonner'
import { useCart } from '@/features/cart/cart-context'

const link = ({ isActive }: { isActive: boolean }) =>
  `whitespace-nowrap ${isActive ? 'font-semibold' : 'text-muted-foreground hover:text-foreground'}`

export function Layout() {
  const cart = useCart()
  const count = cart.lines.reduce((n, l) => n + l.quantity, 0)
  return (
    <div className="min-h-svh">
      <header className="border-b">
        <nav className="mx-auto flex max-w-6xl items-center gap-3 p-4 text-sm sm:gap-6">
          <NavLink to="/" end className="mr-auto text-base font-semibold whitespace-nowrap">Orders demo</NavLink>
          <NavLink to="/" end className={link}>Shop</NavLink>
          <NavLink to="/checkout" className={link}>Basket ({count})</NavLink>
          <NavLink to="/orders" className={link}>Orders</NavLink>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl p-4">
        <Outlet />
      </main>
      <Toaster richColors />
    </div>
  )
}
