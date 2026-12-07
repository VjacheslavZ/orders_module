import { CompassIcon } from 'lucide-react'
import { Link, useRouteError } from 'react-router'
import { EmptyState, ErrorState } from '@/components/page-states'
import { Button } from '@/components/ui/button'

/** A URL that matches no page. */
export function NotFoundPage() {
  return (
    <EmptyState icon={<CompassIcon />} title="Page not found" description="There is nothing at this address.">
      <Button asChild variant="outline">
        <Link to="/">Go to the shop</Link>
      </Button>
    </EmptyState>
  )
}

/** A page crashed while rendering: say so instead of a blank screen, and offer a reload. */
export function RouteErrorPage() {
  const error = useRouteError()
  console.error(error)
  return (
    <ErrorState
      error={error instanceof Error ? error : new Error(String(error))}
      message={{ title: 'Something went wrong', description: 'This page hit an unexpected error.' }}
      onRetry={() => window.location.reload()}
    >
      <Button asChild variant="ghost">
        <Link to="/">Go to the shop</Link>
      </Button>
    </ErrorState>
  )
}
