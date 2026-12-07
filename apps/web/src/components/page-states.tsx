import { CircleAlertIcon, RefreshCwIcon, TriangleAlertIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { describeError, type ErrorMessage } from '@/lib/errors'

/** A request that failed with nothing to show instead: what went wrong, and a way to retry. */
export function ErrorState({
  error,
  message = describeError(error),
  onRetry,
  children,
}: {
  error: Error
  /** Overrides the message for `error`. */
  message?: ErrorMessage
  onRetry?: () => unknown
  /** More actions, e.g. a link elsewhere. */
  children?: ReactNode
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-12 text-center" role="alert">
      <CircleAlertIcon className="size-8 text-destructive" />
      <h2 className="text-lg font-semibold">{message.title}</h2>
      {message.description && (
        <p className="text-sm whitespace-pre-line text-muted-foreground">{message.description}</p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        {onRetry && (
          <Button variant="outline" onClick={() => void onRetry()}>
            <RefreshCwIcon /> Try again
          </Button>
        )}
        {children}
      </div>
    </div>
  )
}

/** Nothing to show yet: say so, and offer the next step. */
export function EmptyState({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-12 text-center">
      <div className="text-muted-foreground [&_svg]:size-8">{icon}</div>
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
      {children}
    </div>
  )
}

/**
 * Data is on screen but the latest background refresh failed: keep showing it, and say it
 * may be out of date. The query keeps retrying on its own interval.
 */
export function StaleDataNotice({ error }: { error: Error }) {
  const { title } = describeError(error)
  return (
    <Alert>
      <TriangleAlertIcon />
      <AlertTitle>Could not refresh</AlertTitle>
      <AlertDescription>{title}. What you see may be out of date; retrying automatically.</AlertDescription>
    </Alert>
  )
}
