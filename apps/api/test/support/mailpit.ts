import { GenericContainer, Wait } from 'testcontainers';

const SMTP_PORT = 1025;
const HTTP_PORT = 8025;

export interface Email {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

export interface Mailpit {
  /** Point the app's SMTP_HOST / SMTP_PORT here. */
  smtpHost: string;
  smtpPort: number;
  /** Every email received whose subject contains `text`, oldest first. */
  emailsAbout: (text: string) => Promise<Email[]>;
  stop: () => Promise<void>;
}

/**
 * A Mailpit container (the SMTP server with an inbox used in development) for one
 * test file: the app sends real SMTP, and tests read what arrived through its API.
 */
export async function startMailpit(): Promise<Mailpit> {
  const container = await new GenericContainer('axllent/mailpit:v1.34.1')
    .withExposedPorts(SMTP_PORT, HTTP_PORT)
    .withWaitStrategy(Wait.forHttp('/readyz', HTTP_PORT))
    .start();
  const api = `http://${container.getHost()}:${container.getMappedPort(HTTP_PORT)}/api/v1`;
  const get = async <T>(path: string) => {
    const res = await fetch(`${api}${path}`);
    if (!res.ok) throw new Error(`Mailpit ${path}: HTTP ${res.status}`);
    return (await res.json()) as T;
  };

  interface Summary {
    ID: string;
    Subject: string;
  }
  interface Message {
    To: { Address: string }[];
    Subject: string;
    Text: string;
    HTML: string;
  }

  return {
    smtpHost: container.getHost(),
    smtpPort: container.getMappedPort(SMTP_PORT),
    emailsAbout: async (text) => {
      const { messages } = await get<{ messages: Summary[] }>(
        '/messages?limit=1000',
      );
      const matching = messages
        .filter((m) => m.Subject.includes(text))
        .reverse(); // Mailpit lists newest first
      return Promise.all(
        matching.map(async ({ ID }) => {
          const m = await get<Message>(`/message/${ID}`);
          return {
            to: m.To.map((a) => a.Address),
            subject: m.Subject,
            text: m.Text,
            html: m.HTML,
          };
        }),
      );
    },
    stop: async () => {
      await container.stop();
    },
  };
}
