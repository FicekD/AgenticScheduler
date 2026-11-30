import { ChildProcess, spawn } from 'child_process'

// Agents are started through a shell, so on Windows kill() would only end cmd.exe and leave the
// agent itself running. taskkill /T takes the whole tree.
export function killTree(proc: ChildProcess): void {
  if (process.platform === 'win32' && proc.pid) {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true })
  } else {
    proc.kill()
  }
}
