export function isNetworkError(e: unknown): boolean {
  const message = e instanceof Error ? e.message : String(e)
  return message.startsWith('Не удалось подключиться к Яндексу')
}

export function retryDelay(attempt: number): number {
  return Math.min(30_000, 2000 * 2 ** attempt)
}

// Timers are the fallback when the network adapter stays up, but a route to
// Yandex disappears. An online event or a manual retry wakes only waiting tasks.
const retryNow = new EventTarget()
export function reconnectNow() {
  retryNow.dispatchEvent(new Event('retry'))
}

export function waitForConnection(signal: AbortSignal, attempt: number): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(wake, retryDelay(attempt))
    function wake() {
      clearTimeout(timer)
      window.removeEventListener('online', wake)
      retryNow.removeEventListener('retry', wake)
      signal.removeEventListener('abort', wake)
      if (signal.aborted) reject(signal.reason)
      else resolve()
    }
    window.addEventListener('online', wake)
    retryNow.addEventListener('retry', wake)
    signal.addEventListener('abort', wake)
  })
}

export async function retryNetwork<T>(
  task: () => Promise<T>,
  signal: AbortSignal,
  onRetry?: () => void,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      const result = await task()
      signal.throwIfAborted()
      return result
    } catch (e) {
      signal.throwIfAborted()
      if (!isNetworkError(e)) throw e
      onRetry?.()
      await waitForConnection(signal, attempt)
    }
  }
}
