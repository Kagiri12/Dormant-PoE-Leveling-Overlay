'use strict';
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

// Windows only. One long-lived PowerShell process (like focusWatcher.js) that
//  - polls the keyboard (GetAsyncKeyState) so "hold a key combo" works without registering a global
//    shortcut, which means the keys are never swallowed from the game, and
//  - presses Ctrl+C on request so the hovered item is copied.
//
// Protocol, one line each, tab separated.
//   to the helper:   bind <name> <vk,vk,...> | unbind <name> | copy
//   from the helper: ready | down <name> | up <name> | copied
// A binding fires ("down") when its last key goes down while the keys before it are already held, and
// ends ("up") when its FIRST key is released, e.g. Alt+R: press R while holding Alt, release Alt to end.
const CS = String.raw`
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

public static class InputHelper {
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

  class Binding { public string Name; public int[] Keys; public bool Active; public bool LastWasDown; }
  static readonly Dictionary<string, Binding> bindings = new Dictionary<string, Binding>();
  static readonly Queue<string> commands = new Queue<string>();
  static readonly object gate = new object();
  static volatile bool injecting;

  static void Out(string s) { Console.Out.WriteLine(s); Console.Out.Flush(); }

  static bool Down(int vk) {
    if (vk == 0x5B) return (GetAsyncKeyState(0x5B) & 0x8000) != 0 || (GetAsyncKeyState(0x5C) & 0x8000) != 0;
    return (GetAsyncKeyState(vk) & 0x8000) != 0;
  }

  static void Key(byte vk, bool up) {
    keybd_event(vk, (byte)MapVirtualKey(vk, 0), up ? 2u : 0u, UIntPtr.Zero);
    Thread.Sleep(8);
  }

  static void Copy() {
    injecting = true;   // our own Ctrl press must not look like the user's
    try { Key(0x11, false); Key(0x43, false); Key(0x43, true); Key(0x11, true); }
    finally { injecting = false; }
    Out("copied");
  }

  // Brings the main window of a process to the front (used to hand the keyboard back to the game).
  static void FocusPid(int pid) {
    IntPtr h = IntPtr.Zero;
    try { h = System.Diagnostics.Process.GetProcessById(pid).MainWindowHandle; } catch { }
    if (h == IntPtr.Zero) return;
    if (IsIconic(h)) ShowWindow(h, 9);   // 9 = restore
    uint ignored;
    IntPtr fg = GetForegroundWindow();
    uint fgThread = fg == IntPtr.Zero ? 0 : GetWindowThreadProcessId(fg, out ignored);
    uint me = GetCurrentThreadId();
    // Windows only lets the foreground app hand focus on; sharing its input queue for a moment allows it.
    bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
    SetForegroundWindow(h);
    if (attached) AttachThreadInput(me, fgThread, false);
    if (GetForegroundWindow() != h) {    // still refused: a harmless key event makes us the last to have input
      injecting = true;
      try { Key(0x87, false); Key(0x87, true); } finally { injecting = false; }   // F24, bound to nothing
      SetForegroundWindow(h);
    }
  }

  static void Handle(string line) {
    string[] f = line.Split('\t');
    if (f[0] == "copy") { Copy(); return; }
    if (f[0] == "focus" && f.Length > 1) { int pid; if (int.TryParse(f[1], out pid)) FocusPid(pid); return; }
    if (f[0] == "unbind" && f.Length > 1) {
      Binding old;
      if (bindings.TryGetValue(f[1], out old) && old.Active) Out("up\t" + f[1]);
      bindings.Remove(f[1]);
      return;
    }
    if (f[0] == "bind" && f.Length > 2) {
      string[] parts = f[2].Split(',');
      List<int> keys = new List<int>();
      foreach (string p in parts) { int v; if (int.TryParse(p, out v)) keys.Add(v); }
      if (keys.Count == 0) return;
      Binding b = new Binding(); b.Name = f[1]; b.Keys = keys.ToArray();
      Binding prev;
      if (bindings.TryGetValue(f[1], out prev) && prev.Active) Out("up\t" + f[1]);
      bindings[f[1]] = b;
    }
  }

  static void Poll() {
    foreach (Binding b in bindings.Values) {
      bool all = true;
      for (int i = 0; i < b.Keys.Length; i++) { if (!Down(b.Keys[i])) { all = false; break; } }
      bool lastDown = Down(b.Keys[b.Keys.Length - 1]);
      if (all && !b.LastWasDown) { b.Active = true; Out("down\t" + b.Name); }
      else if (b.Active && !Down(b.Keys[0])) { b.Active = false; Out("up\t" + b.Name); }
      b.LastWasDown = lastDown;
    }
  }

  public static void Run() {
    Thread reader = new Thread(() => {
      string line;
      while ((line = Console.In.ReadLine()) != null) { lock (gate) { commands.Enqueue(line); } }
      Environment.Exit(0);   // the app closed our stdin: quit with it
    });
    reader.IsBackground = true;
    reader.Start();
    Out("ready");
    while (true) {
      List<string> batch = null;
      lock (gate) { if (commands.Count > 0) { batch = new List<string>(commands); commands.Clear(); } }
      if (batch != null) { foreach (string c in batch) Handle(c); }
      if (!injecting) Poll();
      Thread.Sleep(15);
    }
  }
}
`;

const SCRIPT = `Add-Type -TypeDefinition @"\n${CS}\n"@\n[InputHelper]::Run()\n`;

// ---------- key names -> virtual-key codes ----------

const MODS = { control: 0x11, ctrl: 0x11, alt: 0x12, shift: 0x10, super: 0x5B, win: 0x5B, meta: 0x5B };
const NAMED = {
  left: 0x25, up: 0x26, right: 0x27, down: 0x28, space: 0x20, insert: 0x2D, delete: 0x2E,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, tab: 0x09, backspace: 0x08,
};

function keyToVk(name) {
  const n = String(name).trim();
  if (/^[A-Za-z]$/.test(n)) return n.toUpperCase().charCodeAt(0);
  if (/^\d$/.test(n)) return n.charCodeAt(0);
  let m = /^f(\d{1,2})$/i.exec(n);
  if (m && m[1] >= 1 && m[1] <= 24) return 0x6F + Number(m[1]);
  m = /^num(\d)$/i.exec(n);
  if (m) return 0x60 + Number(m[1]);
  return NAMED[n.toLowerCase()] || null;
}

/** "Alt+R" -> [0x12, 0x52]. Everything before the last key must be Ctrl/Alt/Shift/Super. null if invalid. */
function specToVks(spec) {
  if (typeof spec !== 'string' || !spec.trim()) return null;
  const parts = spec.split('+').map((s) => s.trim());
  if (parts.some((p) => !p)) return null;
  const last = keyToVk(parts[parts.length - 1]);
  if (!last || Object.values(MODS).includes(last)) return null;
  const vks = [];
  for (const p of parts.slice(0, -1)) {
    const v = MODS[p.toLowerCase()];
    if (!v) return null;
    vks.push(v);
  }
  return [...vks, last];
}

/** Emits 'down' / 'up' (binding name), and 'error'. */
class InputHelper extends EventEmitter {
  start() {
    if (process.platform !== 'win32' || this.child) return;
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    this.child = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-EncodedCommand', encoded], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.errText = '';
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (c) => { if (this.errText.length < 4000) this.errText += c; });
    let buf = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        const [type, name] = line.split('\t');
        if (type === 'down' || type === 'up') this.emit(type, name);
        else if (type === 'copied') this.emit('copied');
        else if (type === 'ready') this.emit('ready');
      }
    });
    this.child.stdin.on('error', () => { /* helper gone: handled by 'exit' */ });
    this.child.on('error', (err) => this.emit('error', err));
    this.child.on('exit', () => {
      this.child = null;
      // PowerShell reports compile errors as CLIXML on stderr; strip the markup so the text is readable.
      const why = this.errText.replace(/<[^>]*>/g, ' ').replace(/_x000D__x000A_/g, '\n').replace(/#< CLIXML/g, '').trim();
      this.emit('error', new Error(why ? `input helper exited: ${why.slice(0, 600)}` : 'input helper exited'));
    });
  }

  _send(line) {
    if (this.child && this.child.stdin.writable) this.child.stdin.write(line + '\n');
  }

  bind(name, vks) { this._send(`bind\t${name}\t${vks.join(',')}`); }
  unbind(name) { this._send(`unbind\t${name}`); }

  /** Brings the main window of the process with this id to the front. Does nothing if it is gone. */
  focusWindow(pid) {
    if (this.child && Number.isInteger(pid) && pid > 0) this._send(`focus\t${pid}`);
  }

  /** Presses Ctrl+C in the focused window; resolves once the keys were sent (or after 1 s). */
  copy() {
    return new Promise((resolve) => {
      if (!this.child) { resolve(); return; }
      const done = () => { clearTimeout(timer); this.removeListener('copied', done); resolve(); };
      const timer = setTimeout(done, 1000);
      this.once('copied', done);
      this._send('copy');
    });
  }

  stop() {
    if (!this.child) return;
    this.child.removeAllListeners('exit');
    try { this.child.stdin.end(); } catch (_) { /* already closed */ }
    this.child.kill();
    this.child = null;
  }
}

module.exports = { InputHelper, specToVks };
