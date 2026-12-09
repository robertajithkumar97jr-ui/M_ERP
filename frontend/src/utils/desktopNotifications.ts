// Thin wrapper around the browser Notification API. These only fire while
// this tab is loaded (foreground, backgrounded, or minimised) - there is no
// service worker / push subscription, so nothing pops once the tab/browser
// is closed, by design.

export function ensureNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) return
  if (Notification.permission === 'default') {
    Notification.requestPermission().catch(() => { /* ignore */ })
  }
}

export function showDesktopNotification(
  title: string,
  options: NotificationOptions & { onClick?: () => void } = {},
) {
  if (typeof window === 'undefined' || !('Notification' in window)) return
  if (Notification.permission !== 'granted') return

  const { onClick, ...rest } = options
  try {
    const n = new Notification(title, { icon: '/gudbro-merp-logo.png', ...rest })
    n.onclick = () => {
      window.focus()
      onClick?.()
      n.close()
    }
  } catch { /* ignore */ }
}
