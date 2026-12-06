/** Ids of the seeded products (`prisma/seed-data/products.json`), by name. */
export const PRODUCT = {
  /** Furniture, 5 in stock. */
  oakDesk: '18358c4c-d73b-4a03-0b7c-89e877f07b40',
  /** Furniture, the last one in stock. */
  officeChair: 'ee486082-0547-69ff-ed30-1c17b6fe156a',
  /** Electronics, out of stock but may be sold out of stock (pre-order). */
  laptop: '4e0227e7-05bc-83dd-b692-a6a3bdc7af30',
  /** Electronics, out of stock and not sold out of stock. */
  monitor: 'daca6a04-ca90-020b-e7b4-a1fd7e05cf1f',
  /** Electronics, GBP price only. */
  headphones: 'd72d88d4-0c8e-ac46-a255-185ae55451ea',
  /** No category, EUR price only. */
  tableLamp: 'aebc2d09-8424-5c11-efd2-5da36989011a',
  /** No category, 100 in stock. */
  coffeeMug: 'b0afb2f0-9730-2f8c-8e03-e5102029c4fe',
} as const;

/** Well-formed ids that match no product. */
export const UNKNOWN_PRODUCT = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
] as const;
