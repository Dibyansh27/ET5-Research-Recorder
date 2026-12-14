import assert from 'node:assert/strict';
import test from 'node:test';

import { DaemonClient } from '../daemon-client.mjs';
import {
  CLIENT_COMMAND,
  GAZE_SAMPLE_SIZE,
  SERVER_MESSAGE,
  encodeDaemonMessage,
} from '../protocol.mjs';

class FakeWebSocket extends EventTarget {
  static instance;

  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeWebSocket.instance = this;
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    });
  }

  send(input) {
    const message = new Uint8Array(input);
    this.sent.push(message);
    const command = message[0];
    if (command === CLIENT_COMMAND.GET_DISPLAY_AREA) {
      const area = new ArrayBuffer(72);
      const view = new DataView(area);
      [
        -300, 200, 0,
        300, 200, 0,
        -300, -140, 0,
      ].forEach((value, index) => view.setFloat64(index * 8, value, true));
      this.push(SERVER_MESSAGE.DISPLAY_AREA, new Uint8Array(area));
    } else if (command !== CLIENT_COMMAND.SUBSCRIBE) {
      this.push(SERVER_MESSAGE.RESPONSE, new Uint8Array([command]));
    }
  }

  push(type, payload) {
    const message = encodeDaemonMessage(type, payload);
    this.dispatchEvent(new MessageEvent('message', { data: message.buffer }));
  }

  close(code = 1000, reason = '') {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent('close', { code, reason }));
  }
}

test('connects, serializes a display request, and decodes a synthetic gaze notification', async () => {
  const client = new DaemonClient('ws://127.0.0.1:7081', { WebSocketImpl: FakeWebSocket });
  await client.connect();
  client.subscribe();
  const area = await client.getDisplayArea();
  assert.deepEqual(area.tl, { x: -300, y: 200, z: 0 });
  assert.equal(FakeWebSocket.instance.sent[0][0], CLIENT_COMMAND.SUBSCRIBE);
  assert.equal(FakeWebSocket.instance.sent[1][0], CLIENT_COMMAND.GET_DISPLAY_AREA);

  const gaze = new Uint8Array(GAZE_SAMPLE_SIZE);
  const view = new DataView(gaze.buffer);
  view.setUint32(0, (1 << 0) | (1 << 1), true);
  view.setUint32(4, 42, true);
  view.setBigInt64(16, 99_000n, true);
  const samplePromise = new Promise((resolve) => client.once('sample', resolve));
  FakeWebSocket.instance.push(SERVER_MESSAGE.GAZE, gaze);
  const sample = await samplePromise;
  assert.equal(sample.frame_counter, 42);
  assert.equal(sample.timestamp_us, 99_000);
  await client.close();
});

test('rejects calibration profiles above the daemon safety limit', async () => {
  const client = new DaemonClient('ws://127.0.0.1:7081', { WebSocketImpl: FakeWebSocket });
  await client.connect();
  assert.throws(() => client.applyCalibration(new Uint8Array(4_001)), /maximum safe daemon payload/);
  await client.close();
});

test('sends the research daemon calibration-cancel command', async () => {
  const client = new DaemonClient('ws://127.0.0.1:7081', { WebSocketImpl: FakeWebSocket });
  await client.connect();
  await client.startCalibration();
  await client.cancelCalibration();
  assert.deepEqual(
    FakeWebSocket.instance.sent.map((message) => message[0]),
    [CLIENT_COMMAND.START_CALIBRATION, CLIENT_COMMAND.CANCEL_CALIBRATION],
  );
  await client.close();
});
