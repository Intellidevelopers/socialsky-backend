import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import app from '../app';
import { initSocket, closeSocketAdapter } from '../config/socket';
import logger from '../shared/logger';

// A real second process with its own Socket.IO room map, cache and DB pool.
async function run() {
  const uri = process.env.KRUVIQ_TEST_MONGO_URI;
  const dbName = process.env.RELAY_TEST_DB;
  if (!process.send || process.env.NODE_ENV !== 'test' || !dbName?.match(/^test_relay_[a-f0-9]{24}$/) ||
      !uri?.match(/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/)) throw Error('Expected isolated relay test');
  logger.silent = true;
  await mongoose.connect(uri, { dbName, autoIndex: false });
  const server = createServer(app);
  const io = await initSocket(server);
  process.once('disconnect', async () => {
    await closeSocketAdapter();
    server.closeAllConnections();
    await io.close();
    await mongoose.disconnect();
  });
  server.listen(0, '127.0.0.1', () => process.send?.((server.address() as AddressInfo).port));
}
void run();
