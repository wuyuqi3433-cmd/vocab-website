const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SWIFT_SRC = path.join(__dirname, 'vision-ocr.swift');
const BIN_DIR = path.join(__dirname, 'bin');
const BIN_PATH = path.join(BIN_DIR, 'vision-ocr');
const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB
const OCR_TIMEOUT_MS = 45000;

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff',
  'image/heic': '.heic',
  'image/heif': '.heif',
};

let compilePromise = null;
let workerProc = null;
let workerStdoutBuf = '';
let activeTask = null;
const taskQueue = [];

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        err.stdout = stdout;
        return reject(err);
      }
      resolve({ stdout, stderr });
    });
  });
}

function needsCompile() {
  if (!fs.existsSync(BIN_PATH)) return true;
  try {
    const srcStat = fs.statSync(SWIFT_SRC);
    const binStat = fs.statSync(BIN_PATH);
    return srcStat.mtimeMs > binStat.mtimeMs;
  } catch {
    return true;
  }
}

async function ensureBinary() {
  if (!needsCompile()) return BIN_PATH;
  if (process.platform !== 'darwin') {
    throw new Error('当前图片识别依赖 macOS 原生 Vision 框架，暂不支持非 macOS 环境');
  }
  if (!compilePromise) {
    compilePromise = (async () => {
      fs.mkdirSync(BIN_DIR, { recursive: true });
      await execFileAsync('swiftc', ['-O', SWIFT_SRC, '-o', BIN_PATH], { timeout: 60000 });
      return BIN_PATH;
    })().finally(() => {
      compilePromise = null;
    });
  }
  return compilePromise;
}

function stopWorker(reason) {
  if (activeTask) {
    clearTimeout(activeTask.timer);
    const rej = activeTask.reject;
    activeTask = null;
    rej(new Error(reason || 'OCR 识别进程已终止'));
  }
  if (workerProc) {
    try { workerProc.kill(); } catch {}
    workerProc = null;
  }
  workerStdoutBuf = '';
}

function pumpQueue(binPath) {
  if (activeTask || !taskQueue.length) return;
  const task = taskQueue.shift();
  activeTask = task;

  if (!workerProc || workerProc.killed || workerProc.exitCode !== null) {
    workerStdoutBuf = '';
    workerProc = spawn(binPath, ['--worker'], { stdio: ['pipe', 'pipe', 'pipe'] });
    workerProc.stdout.setEncoding('utf8');
    workerProc.stdout.on('data', (chunk) => {
      workerStdoutBuf += chunk;
      let nl;
      while ((nl = workerStdoutBuf.indexOf('\n')) !== -1) {
        const line = workerStdoutBuf.slice(0, nl).trim();
        workerStdoutBuf = workerStdoutBuf.slice(nl + 1);
        if (!line || !activeTask) continue;
        const cur = activeTask;
        activeTask = null;
        clearTimeout(cur.timer);
        try {
          cur.resolve(JSON.parse(line));
        } catch {
          cur.reject(new Error('OCR 返回数据格式无效'));
        }
        pumpQueue(binPath);
      }
    });
    workerProc.on('exit', () => {
      workerProc = null;
      if (activeTask) {
        const cur = activeTask;
        activeTask = null;
        clearTimeout(cur.timer);
        cur.reject(new Error('OCR 识别进程异常退出'));
      }
      if (taskQueue.length) pumpQueue(binPath);
    });
    workerProc.on('error', (err) => {
      stopWorker(`OCR 识别进程启动失败：${err.message}`);
    });
  }

  task.timer = setTimeout(() => {
    stopWorker('图片文字识别超时，请重试');
    if (taskQueue.length) pumpQueue(binPath);
  }, OCR_TIMEOUT_MS);

  workerProc.stdin.write(`${task.filePath}\n`);
}

process.on('exit', () => {
  if (workerProc) {
    try { workerProc.kill(); } catch {}
  }
});

function detectExtFromBuffer(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  if (buf.subarray(0, 3).toString('ascii') === 'GIF') return '.gif';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return '.bmp';
  if ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00)
    || (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)) return '.tiff';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/i.test(brand)) return '.heic';
  }
  return null;
}

function decodeImageDataUrl(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw Object.assign(new Error('请提供有效的图片数据'), { status: 400 });
  }
  let mime = '';
  let b64 = input.trim();
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(b64);
  if (m) {
    mime = m[1].toLowerCase().trim();
    b64 = m[2].replace(/\s+/g, '');
  } else {
    b64 = b64.replace(/\s+/g, '');
  }
  if (!b64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) {
    throw Object.assign(new Error('图片编码格式无效'), { status: 400 });
  }
  const approxBytes = Math.floor(b64.length * 0.75);
  if (approxBytes > MAX_IMAGE_BYTES) {
    throw Object.assign(new Error('单张图片不能超过 20MB'), { status: 413 });
  }
  const buffer = Buffer.from(b64, 'base64');
  if (!buffer.length) {
    throw Object.assign(new Error('图片内容为空'), { status: 400 });
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw Object.assign(new Error('单张图片不能超过 20MB'), { status: 413 });
  }
  const magicExt = detectExtFromBuffer(buffer);
  const ext = magicExt || MIME_EXT[mime];
  if (!ext) {
    throw Object.assign(new Error('不支持的图片格式，请上传 PNG、JPG、WEBP 或 HEIC 图片'), { status: 400 });
  }
  return { buffer, ext };
}

async function recognizeImageBuffer(buffer, ext = '.png') {
  const bin = await ensureBinary();
  const tmpFile = path.join(os.tmpdir(), `vocab-ocr-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  try {
    fs.writeFileSync(tmpFile, buffer);
    const parsed = await new Promise((resolve, reject) => {
      taskQueue.push({ filePath: tmpFile, resolve, reject, timer: null });
      pumpQueue(bin);
    });
    if (!parsed.ok) {
      throw new Error(parsed.error || 'Vision 识别失败');
    }
    const lines = Array.isArray(parsed.lines) ? parsed.lines : [];
    const tokens = Array.isArray(parsed.tokens) ? parsed.tokens : [];
    return {
      lines,
      tokens,
      rawText: lines.map((l) => String(l.text || '')).join('\n'),
    };
  } catch (err) {
    const detail = (err.message || '').trim();
    throw new Error(detail.startsWith('图片文字识别') ? detail : `图片文字识别失败${detail ? `：${detail.slice(0, 160)}` : ''}`);
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}

module.exports = {
  ensureBinary,
  decodeImageDataUrl,
  recognizeImageBuffer,
  MAX_IMAGE_BYTES,
};
