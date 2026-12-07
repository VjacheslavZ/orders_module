import type { Country } from '@orders/shared'

export const COUNTRIES: Country[] = ['GB', 'IE']

export const COUNTRY_NAME: Record<Country, string> = {
  GB: 'United Kingdom',
  IE: 'Ireland',
}
