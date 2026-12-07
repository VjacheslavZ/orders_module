import { expect, test } from '@playwright/test'
import { emailsWithSubject } from './support/mailpit.ts'

// Seed data: Bob is a UK customer with no coupons; a Coffee Mug is £8.99 before VAT and has
// plenty of stock, so the test can run again and again on the same database.
const CUSTOMER = 'bob@example.com'
const PRODUCT = 'Coffee Mug'
const TOTAL = '£10.79' // £8.99 + 20% UK VAT

// The worker sends emails and processes refunds from queues; allow it a few polling rounds.
const BACKGROUND = { timeout: 30_000 }

test('a customer orders, pays, gets the confirmation email and is refunded', async ({ page, request }) => {
  await test.step('add a product to the basket', async () => {
    await page.goto('/')
    await page.getByRole('button', { name: 'GB', exact: true }).click()
    await page.locator('[data-slot="card"]', { hasText: PRODUCT }).getByRole('button', { name: 'Add to basket' }).click()
    await page.getByRole('link', { name: 'Basket (1)' }).click()
  })

  await test.step('review and place the order', async () => {
    await page.getByLabel('Email').fill(CUSTOMER)
    await page.getByRole('button', { name: 'Review order' }).click()
    await expect(page.getByText('Order summary')).toBeVisible()
    await page.getByRole('button', { name: 'Place order' }).click()
    await expect(page).toHaveURL(/\/orders\/[\w-]+$/)
  })

  // The title is the order number followed by its status badges.
  const title = page.locator('[data-slot="card-title"]', { hasText: /ORD-\d+/ })
  const number = (await title.textContent())!.match(/ORD-\d+/)![0]
  await expect(page.getByText('Pay within')).toBeVisible()

  await test.step('pay', async () => {
    await page.getByRole('button', { name: 'Pay (simulate success)' }).click()
    await expect(page.getByText('Payment received: your order is confirmed')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Request full refund' })).toBeVisible()
  })

  await test.step('the confirmation email arrives', async () => {
    const subject = `Order ${number} confirmed`
    await expect.poll(async () => (await emailsWithSubject(request, subject)).length, BACKGROUND).toBe(1)
    const [email] = await emailsWithSubject(request, subject)
    expect(email.to).toEqual([CUSTOMER])
    expect(email.text).toContain(PRODUCT)
    expect(email.text).toContain(TOTAL)
  })

  await test.step('ask for a refund and see it completed', async () => {
    await page.getByRole('button', { name: 'Request full refund' }).click()
    await page.getByRole('button', { name: `Yes, refund ${TOTAL}` }).click()
    await expect(page.getByText('Refund requested')).toBeVisible()
    await expect(page.getByText('Refund in progress')).toBeVisible()
    // The page polls the order while the worker refunds it with the (simulated) provider.
    await expect(page.getByText(`${TOTAL} was refunded on`)).toBeVisible(BACKGROUND)
    await expect(page.getByText('Refund complete')).toBeVisible()
  })

  await test.step('the refund email arrives', async () => {
    const subject = `Refund for order ${number} completed`
    await expect.poll(async () => (await emailsWithSubject(request, subject)).length, BACKGROUND).toBe(1)
    const [email] = await emailsWithSubject(request, subject)
    expect(email.to).toEqual([CUSTOMER])
    expect(email.text).toContain(TOTAL)
  })
})
