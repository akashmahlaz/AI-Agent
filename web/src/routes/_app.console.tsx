import { createFileRoute } from '@tanstack/react-router'
import { ConsoleShell } from '@/app/console/shell'

// The console for lovecode's own admins (users.role = 'admin').
export const Route = createFileRoute('/_app/console')({ component: ConsoleShell })
