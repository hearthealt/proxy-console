import { HttpError } from '../errors.js';
import { abortable } from '../upstream.js';

export const isModelId = value => typeof value === 'string' && /^[^\s\x00-\x1f\x7f]{1,200}$/u.test(value);

export async function readCatalog(body, signal) {
  if (!body) return null;
  const reader = body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await abortable(reader.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) throw new HttpError(502, '上游模型列表过大', 'upstream_error');
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')); }
  catch { return null; }
}
