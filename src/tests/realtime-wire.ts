import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

export async function until(predicate: () => boolean, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (!predicate() && Date.now() < deadline) await delay(25);
  return predicate();
}

// Node's built-in WebSocket exercises the same Engine.IO transport used by mobile.
export async function connect(port: number, token: string) {
  const socket = new WebSocket('ws://127.0.0.1:' + port + '/socket.io/?EIO=4&transport=websocket');
  const events: [string, any][] = [];
  let connected = false;
  let terminal = false;
  socket.onmessage = ({ data }) => {
    const frame = String(data);
    if (frame.startsWith('0')) socket.send('40' + JSON.stringify({ token }));
    if (frame === '41' || frame.startsWith('44')) terminal = true;
    if (frame.startsWith('40')) connected = true;
    if (frame === '2') socket.send('3');
    if (frame.startsWith('42')) events.push(JSON.parse(frame.slice(2)));
  };
  assert.ok(await until(() => connected), 'socket should authenticate');
  return { socket, events, terminal:()=>terminal, count: (name: string) => events.filter(e => e[0] === name).length };
}
