import { expect, test } from '@playwright/test'

// Seed data: a Coffee Mug is £8.99 / €9.99 before VAT. Bob is a UK customer (GBP, 20% VAT).
const PRODUCT = 'Coffee Mug'
const UK_PRICE = '£10.79' // £8.99 + 20% VAT
const IE_PRICE = '€12.29' // €9.99 + 23% VAT

test('the shop shows VAT-inclusive prices per delivery country, and checkout reprices for the account', async ({ page }) => {
  const card = page.locator('[data-slot="card"]', { hasText: PRODUCT })
  const basket = page.locator('[data-slot="card"]', { hasText: 'Review order' })

  await test.step('prices include the chosen country’s VAT', async () => {
    await page.goto('/')
    await page.getByRole('button', { name: 'GB', exact: true }).click()
    await expect(card).toContainText(UK_PRICE)
    await page.getByRole('button', { name: 'IE', exact: true }).click()
    await expect(card).toContainText(IE_PRICE)
  })

  await test.step('the basket shows the same price', async () => {
    await card.getByRole('button', { name: 'Add to basket' }).click()
    await page.getByRole('link', { name: 'Basket (1)' }).click()
    await expect(basket).toContainText(IE_PRICE)
  })

  await test.step('a UK customer gets the order priced for the UK, and is told so', async () => {
    await page.getByLabel('Email').fill('bob@example.com')
    await page.getByRole('button', { name: 'Review order' }).click()

    const summary = page.locator('[data-slot="card"]', { hasText: 'Order summary' })
    await expect(summary.getByRole('status')).toHaveText(
      'Prices recalculated for your account: delivery to United Kingdom, in GBP, with 20% VAT.',
    )
    await expect(summary).toContainText(UK_PRICE)
    // The basket is now priced for the customer's country too.
    await expect(basket).toContainText(UK_PRICE)
  })
})
