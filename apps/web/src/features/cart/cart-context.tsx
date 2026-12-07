import type { Country } from '@orders/shared'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

/** A basket line holds no price: prices come from the catalogue for the chosen delivery country. */
export interface CartLine {
  productId: string
  name: string
  quantity: number
}

interface CartState {
  /** Delivery country the shop shows prices for (currency and VAT). */
  country: Country
  setCountry: (country: Country) => void
  lines: CartLine[]
  add: (line: Omit<CartLine, 'quantity'>) => void
  setQuantity: (productId: string, quantity: number) => void
  remove: (productId: string) => void
  clear: () => void
}

const CartContext = createContext<CartState | null>(null)
// v2: country instead of currency, and no prices in the lines.
const STORAGE_KEY = 'orders.cart.v2'

const load = (): { country: Country; lines: CartLine[] } => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved) return JSON.parse(saved)
  } catch {
    // Unreadable or blocked storage: start with an empty basket.
  }
  return { country: 'GB', lines: [] }
}

/** Basket lives in the browser only; prices are re-calculated by the API. */
export function CartProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(load)

  useEffect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(state)), [state])

  const value = useMemo<CartState>(
    () => ({
      ...state,
      // The basket keeps its lines: they are simply priced for the new country.
      setCountry: (country) => setState((s) => ({ ...s, country })),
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
