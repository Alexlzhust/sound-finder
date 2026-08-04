class AppError extends Error {
  constructor(statusCode, message, headers = {}) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.headers = headers;
  }
}

async function readJsonBody(request, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      if (typeof request.resume === 'function') request.resume();
      throw new AppError(413, 'request body too large');
    }
    chunks.push(buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AppError(400, 'invalid JSON body');
  }
}

class BoundedCache {
  constructor({ max, ttlMs, now = Date.now }) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.now = now;
    this.entries = new Map();
  }

  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = this.ttlMs) {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: this.now() + ttlMs });
    while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value);
    return value;
  }
}

class FixedWindowLimiter {
  constructor({ limit, windowMs, maxClients, now = Date.now }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxClients = maxClients;
    this.now = now;
    this.clients = new Map();
  }

  consume(key) {
    const currentTime = this.now();
    for (const [client, record] of this.clients) {
      if (record.startedAt + this.windowMs <= currentTime) this.clients.delete(client);
    }

    let record = this.clients.get(key);
    if (!record) {
      while (this.clients.size >= this.maxClients) this.clients.delete(this.clients.keys().next().value);
      record = { count: 0, startedAt: currentTime };
      this.clients.set(key, record);
    }

    record.count += 1;
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((record.startedAt + this.windowMs - currentTime) / 1000)
    );
    return { allowed: record.count <= this.limit, retryAfterSeconds };
  }
}

class Semaphore {
  constructor(limit) {
    this.limit = limit;
    this.active = 0;
    this.queue = [];
  }

  async run(operation) {
    if (this.active >= this.limit) await new Promise((resolve) => this.queue.push(resolve));
    this.active += 1;
    try {
      return await operation();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

module.exports = {
  AppError,
  BoundedCache,
  FixedWindowLimiter,
  Semaphore,
  readJsonBody,
};
