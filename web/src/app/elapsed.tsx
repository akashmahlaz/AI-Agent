import { useEffect, useState } from 'react'
import { duration } from '@/lib/time'

/** Time since `since`, ticking once a second: "38s", "12m 40s". */
export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return <>{duration(Math.max(0, now - since))}</>
}
