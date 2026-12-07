import type { Country } from '@orders/shared'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

/** The catalogue priced for a delivery country. Shared by the shop and the basket. */
export const useProducts = (country: Country) =>
  useQuery({
    queryKey: ['products', country],
    queryFn: () => api.products(country),
  })
