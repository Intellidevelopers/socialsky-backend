import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import express from 'express';
import { postUpload } from '../shared/middleware/upload.middleware';
import { errorHandler } from '../shared/middleware/error.middleware';
import { IMAGE_BYTES } from '../shared/services/media-ingress';
import logger from '../shared/logger';

test('concurrent multipart uploads use disk, enforce the image cap and clean up', async t => {
  logger.silent = true;
  const app = express();
  const paths: string[] = [];
  let buffered = 0;
  app.post('/', postUpload.array('files', 10), (req, res) => {
    const [file] = req.files as Express.Multer.File[];
    paths.push(file.path);
    buffered += file.buffer?.length || 0;
    res.json({ size: file.size, onDisk: existsSync(file.path) });
  });
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const upload = (length: number) => {
    const bytes = new Uint8Array(length);
    bytes.set([255, 216, 255]);
    const form = new FormData();
    form.append('files', new Blob([bytes], { type: 'image/jpeg' }), 'fixture.jpg');
    return fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(20000) });
  };
  const results = await Promise.all(Array.from({ length: 4 }, () => upload(IMAGE_BYTES)));
  for (const response of results) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { size: IMAGE_BYTES, onDisk: true });
  }
  assert.equal(buffered, 0);
  assert.equal((await upload(IMAGE_BYTES + 1)).status, 413);
  for (let i = 0; i < 30 && paths.some(path => existsSync(path)); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(paths.filter(path => existsSync(path)).length, 0);
  console.log('4 x 10 MiB multipart, buffered bytes in handler', buffered, 'remaining paths', 0);
});
