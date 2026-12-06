import type { Currency } from '@orders/shared'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export interface CartLine {
  productId: string
  name: string
  unitPriceNet: number
  quantity: number
}

interface CartState {
  currency: Currency
  setCurrency: (currency: Currency) => void
  lines: CartLine[]
  add: (line: Omit<CartLine, 'quantity'>) => void
  setQuantity: (productId: string, quantity: number) => void
  remove: (productId: string) => void
  clear: () => void
}

const CartContext = createContext<CartState | null>(null)
const STORAGE_KEY = 'orders.cart.v1'

/** Basket lives in the browser only; prices are re-calculated by the API. */
export function CartProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ currency: Currency; lines: CartLine[] }>(() => {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved ? JSON.parse(saved) : { currency: 'GBP', lines: [] }
  })

  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(state)), [state])

  const value = useMemo<CartState>(
    () => ({
      ...state,
      // Prices differ per currency, so switching empties the basket.
      setCurrency: (currency) => setState({ currency, lines: [] }),
      add: (line) =>
        setState((s) => {
          const existing = s.lines.find((l) => l.productId === line.productId)
          const lines = existing
            ? s.lines.map((l) =>
                l.productId === line.productId ? { ...l, quantity: l.quantity + 1 } : l,
              )
            : [...s.lines, { ...line, quantity: 1 }]
          return { ...s, lines }
        }),
      setQuantity: (productId, quantity) =>
        setState((s) => ({
          ...s,
          lines:
            quantity <= 0
              ? s.lines.filter((l) => l.productId !== productId)
              : s.lines.map((l) => (l.productId === productId ? { ...l, quantity } : l)),
        })),
      remove: (productId) =>
        setState((s) => ({ ...s, lines: s.lines.filter((l) => l.productId !== productId) })),
      clear: () => setState((s) => ({ ...s, lines: [] })),
    }),
    [state],
  )

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

export function useCart() {
  const ctx = useContext(CartContext)
  if (!ctx) throw new Error('useCart must be used inside CartProvider')
  return ctx
}
