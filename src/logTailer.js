const fs = require('fs');
const { EventEmitter } = require('events');
const { StringDecoder } = require('string_decoder');

/**
 * Polls a growing log file and emits each new complete line as 'line'.
 * Starts at the end of the file, so old history is not replayed.
 * Polling is used instead of fs.watch because watch is unreliable on Windows
 * for files that another process is holding open.
 */
class LogTailer extends EventEmitter {
  constructor(filePath, intervalMs = 400) {
    super();
    this.filePath = filePath;
    this.intervalMs = intervalMs;
    this.offset = 0;
    this.remainder = '';
    this.decoder = new StringDecoder('utf8');
    this.timer = null;
    this.busy = false;
  }

  async start() {
    try {
      const st = await fs.promises.stat(this.filePath);
      this.offset = st.size;
    } catch (err) {
      this.emit('problem', err);
      this.offset = 0;
    }
    this.timer = setInterval(() => this._poll(), this.intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async _poll() {
    if (this.busy) return;
    this.busy = true;
    try {
      const st = await fs.promises.stat(this.filePath);
      if (st.size < this.offset) {
        // File was truncated or rotated.
        this.offset = 0;
        this.remainder = '';
      }
      if (st.size > this.offset) {
        await this._read(this.offset, st.size);
      }
    } catch (err) {
      // The file can be briefly unavailable; try again next tick.
    } finally {
      this.busy = false;
    }
  }

  async _read(start, end) {
    const fh = await fs.promises.open(this.filePath, 'r');
    try {
      const buf = Buffer.alloc(end - start);
      const { bytesRead } = await fh.read(buf, 0, buf.length, start);
      this.offset = start + bytesRead;
      const text = this.remainder + this.decoder.write(buf.subarray(0, bytesRead));
      const lines = text.split(/\r?\n/);
      this.remainder = lines.pop(); // last piece may be an incomplete line
      for (const line of lines) {
        if (line) this.emit('line', line);
      }
    } finally {
      await fh.close();
    }
  }
}

/** Reads the last `maxBytes` of a file as lines (used to restore the current zone on launch). */
async function readTailLines(filePath, maxBytes = 512 * 1024) {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const { size } = await fh.stat();
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (start > 0) lines.shift(); // first line is probably cut in half
    return lines;
  } finally {
    await fh.close();
  }
}

module.exports = { LogTailer, readTailLines };
