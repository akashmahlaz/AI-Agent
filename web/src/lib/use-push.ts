// This browser's notifications for the Settings "Your phone" row: whether
// they're on here, and turning them on, off and testing them. A drop-in
// for the row's sample state (paired, testPush, unpair).
import { useCallback, useEffect, useState } from 'react'
import { currentSubscription, deviceLabel, disablePush, enablePush, pushSupported, testPush } from './push'

export function usePushDevice() {
  const [on, setOn] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void currentSubscription().then((s) => setOn(!!s), () => setOn(false))
  }, [])
  const enable = useCallback(async () => {
    setBusy(true)
    try {
      const r = await enablePush()
      setOn(r === 'on')
      return r
    } finally {
      setBusy(false)
    }
  }, [])
  const disable = useCallback(async () => {
    await disablePush()
    setOn(false)
  }, [])
  const test = useCallback(async () => (await testPush()).sent, [])
  return { supported: pushSupported(), on, busy, label: typeof navigator === 'undefined' ? '' : deviceLabel(), enable, disable, test }
}
