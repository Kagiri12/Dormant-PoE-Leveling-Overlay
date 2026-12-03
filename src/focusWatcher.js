const { spawn } = require('child_process');
const { EventEmitter } = require('events');

// Windows only. One long-lived PowerShell process polls the foreground window and prints a
// line ("<pid>\t<title>") only when it changes, so the cost is a single idle process.
const SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class FgWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
}
"@
$last = ''
while ($true) {
  $h = [FgWin]::GetForegroundWindow(); $p = 0
  [void][FgWin]::GetWindowThreadProcessId($h, [ref]$p)
  $sb = New-Object System.Text.StringBuilder 256
  [void][FgWin]::GetWindowText($h, $sb, 256)
  $line = "$p" + [char]9 + $sb.ToString()
  if ($line -ne $last) { $last = $line; [Console]::Out.WriteLine($line); [Console]::Out.Flush() }
  Start-Sleep -Milliseconds 400
}
`;

/** Emits 'change' ({ pid, title }) when the foreground window changes, and 'error' if it cannot run. */
class FocusWatcher extends EventEmitter {
  start() {
    if (process.platform !== 'win32' || this.child) return;
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    this.child = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let buf = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        const tab = line.indexOf('\t');
        if (tab > 0) this.emit('change', { pid: Number(line.slice(0, tab)), title: line.slice(tab + 1) });
      }
    });
    this.child.on('error', (err) => this.emit('error', err));
    this.child.on('exit', () => { this.child = null; this.emit('error', new Error('focus watcher exited')); });
  }

  stop() {
    if (this.child) { this.child.removeAllListeners('exit'); this.child.kill(); this.child = null; }
  }
}

module.exports = { FocusWatcher };
