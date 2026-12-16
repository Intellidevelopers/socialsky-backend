// Independent API process with an independent in-memory cache for revocation tests.
import mongoose from 'mongoose';
import { AddressInfo } from 'node:net';
import app from '../app';

async function start() {
  const uri = process.env.KRUVIQ_TEST_MONGO_URI;
  const dbName = process.env.TEST_DB_NAME;
  if (process.env.NODE_ENV !== 'test' || !process.send || !dbName || !/^test_publication_[a-f\d]{24}$/.test(dbName) ||
      !uri || !/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=rs0$/.test(uri)) throw Error('Fixture requires loopback');
  await mongoose.connect(uri, { dbName, autoIndex: false, autoCreate: false });
  const server = app.listen(0, '127.0.0.1', () => {
    process.send!('http://127.0.0.1:' + (server.address() as AddressInfo).port);
  });
  process.once('disconnect', async () => {
    server.closeAllConnections();
    server.close();
    await mongoose.disconnect();
    process.exit(0);
  });
}

void start();
