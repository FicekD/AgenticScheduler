import { BrowserWindow, Notification } from 'electron'
import { join } from 'path'

// Windows renders the .ico sharply at every size it needs (taskbar, tray, title, toasts).
export const ICON_PATH = join(__dirname, '../../resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png')

export function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body, icon: ICON_PATH }).show()
}

// The runner and campaign outlive the window: it may be hidden, crashed or being recreated.
export function sendToUi(channel: string, ...args: unknown[]): void {
  const win = BrowserWindow.getAllWindows()[0]
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args)
}
