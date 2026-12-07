import type { APIRequestContext } from '@playwright/test'

/** Mailpit's API: the inbox of the SMTP server the worker sends to in development. */
const MAILPIT_API = `${process.env.MAILPIT_URL ?? 'http://localhost:8025'}/api/v1`

export interface Email {
  to: string[]
  subject: string
  text: string
}

interface Summary {
  ID: string
  Subject: string
}
interface Message {
  To: { Address: string }[]
  Subject: string
  Text: string
}

async function get<T>(request: APIRequestContext, path: string): Promise<T> {
  const res = await request.get(`${MAILPIT_API}${path}`)
  if (!res.ok()) throw new Error(`Mailpit ${path}: HTTP ${res.status()}`)
  return (await res.json()) as T
}

/**
 * Every email in the inbox with exactly this subject. Subjects name the order number, which
 * is unique, so emails left from earlier runs never match.
 */
export async function emailsWithSubject(request: APIRequestContext, subject: string): Promise<Email[]> {
  const query = encodeURIComponent(`subject:"${subject}"`)
  const { messages } = await get<{ messages: Summary[] }>(request, `/search?query=${query}`)
  return Promise.all(
    messages
      .filter((m) => m.Subject === subject)
      .map(async ({ ID }) => {
        const m = await get<Message>(request, `/message/${ID}`)
        return { to: m.To.map((a) => a.Address), subject: m.Subject, text: m.Text }
      }),
  )
}
