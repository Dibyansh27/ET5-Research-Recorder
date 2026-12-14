import { EventEmitter } from 'node:events';

import {
  CLIENT_COMMAND,
  DAEMON_HEADER_SIZE,
  GAZE_SAMPLE_SIZE,
  SERVER_MESSAGE,
  decodeDisplayArea,
  decodeGazeSample,
  encodeDaemonMessage,
} from './protocol.mjs';

const OPEN = 1;
const MAX_DAEMON_PAYLOAD = 2 * 1024 * 1024;
const MAX_CALIBRATION_APPLY_BYTES = 4_000;

function bytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('Expected binary WebSocket data');
}

function encodeF64(...values) {
  const buffer = new ArrayBuffer(values.length * 8);
  const view = new DataView(buffer);
  values.forEach((value, index) => view.setFloat64(index * 8, value, true));
  return new Uint8Array(buffer);
}

function assertFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

function addListener(target, name, listener) {
  if (typeof target.addEventListener === 'function') {
    target.addEventListener(name, listener);
  } else if (typeof target.on === 'function') {
    target.on(name, listener);
  } else {
    target[`on${name}`] = listener;
  }
}

/**
 * A robust, serialized client for tobiifreed's binary WebSocket protocol.
 * Gaze notifications remain full-rate while control requests are serialized.
 */
export class DaemonClient extends EventEmitter {
  constructor(url = 'ws://127.0.0.1:7081', options = {}) {
    super();
    this.url = url;
    this.WebSocketImpl = options.WebSocketImpl ?? globalThis.WebSocket;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 4_000;
    this.defaultRequestTimeoutMs = options.requestTimeoutMs ?? 4_000;
    this.state = 'idle';
    this.displayArea = null;

    this._socket = null;
    this._receiveBuffer = new Uint8Array();
    this._activeRequest = null;
    this._requestTail = Promise.resolve();
    this._connectPromise = null;
    this._manualClose = false;
  }

  get connected() {
    return this.state === 'connected' && this._socket?.readyState === OPEN;
  }

  async connect() {
    if (this.connected) return this;
    if (this._connectPromise) return this._connectPromise;
    if (typeof this.WebSocketImpl !== 'function') {
      throw new Error('This Node runtime does not provide a global WebSocket implementation; Node 22+ is required');
    }

    this.state = 'connecting';
    this._manualClose = false;
    this._receiveBuffer = new Uint8Array();

    this._connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      let socket;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.state = 'disconnected';
        try { socket?.close(); } catch {}
        reject(new Error(`Timed out connecting to ${this.url}`));
      }, this.connectTimeoutMs);

      try {
        socket = new this.WebSocketImpl(this.url);
      } catch (error) {
        clearTimeout(timer);
        settled = true;
        this.state = 'disconnected';
        reject(error);
        return;
      }

      this._socket = socket;
      try { socket.binaryType = 'arraybuffer'; } catch {}

      addListener(socket, 'open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.state = 'connected';
        this.emit('connect', { url: this.url });
        resolve(this);
      });

      addListener(socket, 'message', (event) => {
        this._handleMessage(event?.data ?? event);
      });

      addListener(socket, 'error', (event) => {
        const fault = new Error(`WebSocket error while connected to ${this.url}`);
        fault.cause = event;
        this.emit('fault', fault);
      });

      addListener(socket, 'close', (event = {}) => {
        clearTimeout(timer);
        const wasConnecting = !settled;
        if (wasConnecting) {
          settled = true;
          reject(new Error(
            `WebSocket closed during connect (code=${event.code ?? 'unknown'}, reason=${event.reason || 'none'})`,
          ));
        }
        this._handleClose(event);
      });
    }).finally(() => {
      this._connectPromise = null;
    });

    return this._connectPromise;
  }

  subscribe() {
    this._assertConnected();
    this._send(CLIENT_COMMAND.SUBSCRIBE);
  }

  request(command, payload, timeoutMs = this.defaultRequestTimeoutMs) {
    return this._enqueue(() => this._performRequest(command, payload, timeoutMs));
  }

  async getDisplayArea() {
    const payload = await this.request(CLIENT_COMMAND.GET_DISPLAY_AREA);
    const area = decodeDisplayArea(payload);
    this.displayArea = area;
    return area;
  }

  setDisplayArea({ w, h, ox, oy, z }) {
    for (const [name, value] of Object.entries({ w, h, ox, oy, z })) assertFinite(value, name);
    return this._enqueue(async () => {
      this._send(CLIENT_COMMAND.SET_DISPLAY_AREA, encodeF64(w, h, ox, oy, z));
      const payload = await this._performRequest(CLIENT_COMMAND.GET_DISPLAY_AREA, undefined, 4_000);
      this.displayArea = decodeDisplayArea(payload);
      return this.displayArea;
    });
  }

  setDisplayAreaCorners(area) {
    const points = [area?.tl, area?.tr, area?.bl];
    if (points.some((point) => point == null)) throw new TypeError('Display area requires tl, tr, and bl points');
    const values = points.flatMap((point, index) => ['x', 'y', 'z'].map((axis) => {
      const value = point[axis];
      assertFinite(value, `display point ${index}.${axis}`);
      return value;
    }));
    return this._enqueue(async () => {
      this._send(CLIENT_COMMAND.SET_DISPLAY_AREA_CORNERS, encodeF64(...values));
      const payload = await this._performRequest(CLIENT_COMMAND.GET_DISPLAY_AREA, undefined, 4_000);
      this.displayArea = decodeDisplayArea(payload);
      return this.displayArea;
    });
  }

  startCalibration() {
    return this.request(CLIENT_COMMAND.START_CALIBRATION, undefined, 10_000).then(() => undefined);
  }

  addCalibrationPoint(x, y) {
    assertFinite(x, 'x');
    assertFinite(y, 'y');
    if (x < 0 || x > 1 || y < 0 || y > 1) {
      throw new RangeError('Calibration point x and y must be normalized values in [0,1]');
    }
    return this.request(CLIENT_COMMAND.ADD_CALIBRATION_POINT, encodeF64(x, y), 15_000).then(() => undefined);
  }

  finishCalibration() {
    return this.request(CLIENT_COMMAND.FINISH_CALIBRATION, undefined, 30_000);
  }

  cancelCalibration() {
    return this.request(CLIENT_COMMAND.CANCEL_CALIBRATION, undefined, 10_000).then(() => undefined);
  }

  applyCalibration(blob) {
    const payload = bytes(blob);
    if (payload.byteLength === 0) throw new RangeError('Calibration profile is empty');
    if (payload.byteLength > MAX_CALIBRATION_APPLY_BYTES) {
      throw new RangeError(
        `Calibration profile is ${payload.byteLength} bytes; maximum safe daemon payload is ${MAX_CALIBRATION_APPLY_BYTES}`,
      );
    }
    return this.request(CLIENT_COMMAND.CALIBRATION_APPLY, payload, 15_000).then(() => undefined);
  }

  async close(reason = 'client close') {
    this._manualClose = true;
    const socket = this._socket;
    if (!socket) {
      this.state = 'closed';
      return;
    }
    if (socket.readyState >= 2) {
      this._handleClose({ code: 1000, reason });
      return;
    }
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, 1_000);
      addListener(socket, 'close', () => {
        clearTimeout(timeout);
        resolve();
      });
      try { socket.close(1000, reason.slice(0, 120)); } catch { resolve(); }
    });
  }

  _enqueue(operation) {
    const result = this._requestTail.then(operation, operation);
    this._requestTail = result.catch(() => undefined);
    return result;
  }

  _performRequest(command, payload, timeoutMs) {
    this._assertConnected();
    if (this._activeRequest) throw new Error('Internal error: a daemon request is already active');

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._activeRequest?.command === command) this._activeRequest = null;
        reject(new Error(`Daemon command 0x${command.toString(16)} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this._activeRequest = { command, resolve, reject, timer };
      try {
        this._send(command, payload);
      } catch (error) {
        clearTimeout(timer);
        this._activeRequest = null;
        reject(error);
      }
    });
  }

  _send(command, payload = new Uint8Array()) {
    this._assertConnected();
    this._socket.send(encodeDaemonMessage(command, payload));
  }

  _assertConnected() {
    if (!this.connected) throw new Error(`Daemon is not connected (state=${this.state})`);
  }

  _handleMessage(data) {
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      data.arrayBuffer().then((buffer) => this._consume(bytes(buffer))).catch((error) => this.emit('fault', error));
      return;
    }
    try {
      this._consume(bytes(data));
    } catch (error) {
      this.emit('fault', error);
    }
  }

  _consume(chunk) {
    if (chunk.byteLength === 0) return;
    const combined = new Uint8Array(this._receiveBuffer.byteLength + chunk.byteLength);
    combined.set(this._receiveBuffer);
    combined.set(chunk, this._receiveBuffer.byteLength);
    this._receiveBuffer = combined;

    let offset = 0;
    while (this._receiveBuffer.byteLength - offset >= DAEMON_HEADER_SIZE) {
      const view = new DataView(
        this._receiveBuffer.buffer,
        this._receiveBuffer.byteOffset + offset,
        DAEMON_HEADER_SIZE,
      );
      const type = view.getUint8(0);
      const payloadLength = view.getUint32(1, true);
      if (payloadLength > MAX_DAEMON_PAYLOAD) {
        throw new RangeError(`Daemon payload length ${payloadLength} exceeds safety limit`);
      }
      const end = offset + DAEMON_HEADER_SIZE + payloadLength;
      if (end > this._receiveBuffer.byteLength) break;
      const payload = this._receiveBuffer.slice(offset + DAEMON_HEADER_SIZE, end);
      this._dispatch(type, payload);
      offset = end;
    }
    if (offset > 0) this._receiveBuffer = this._receiveBuffer.slice(offset);
  }

  _dispatch(type, payload) {
    if (type === SERVER_MESSAGE.GAZE) {
      if (payload.byteLength !== GAZE_SAMPLE_SIZE) {
        this.emit('fault', new RangeError(
          `Ignoring gaze payload of ${payload.byteLength} bytes; expected exactly ${GAZE_SAMPLE_SIZE}`,
        ));
        return;
      }
      this.emit('sample', decodeGazeSample(payload));
      return;
    }

    if (type === SERVER_MESSAGE.RESPONSE) {
      if (payload.byteLength < 1) {
        this.emit('fault', new RangeError('Daemon response omitted its command byte'));
        return;
      }
      const command = payload[0];
      this._resolveRequest(command, payload.slice(1));
      return;
    }

    if (type === SERVER_MESSAGE.DISPLAY_AREA) {
      this._resolveRequest(CLIENT_COMMAND.GET_DISPLAY_AREA, payload);
      return;
    }

    if (type === SERVER_MESSAGE.ERROR) {
      const code = payload.byteLength >= 4
        ? new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, true)
        : null;
      const error = new Error(`Daemon rejected command${code == null ? '' : ` (error 0x${code.toString(16)})`}`);
      error.code = code;
      const active = this._activeRequest;
      if (active) {
        clearTimeout(active.timer);
        this._activeRequest = null;
        active.reject(error);
      }
      this.emit('daemon-error', error);
      return;
    }

    this.emit('fault', new Error(`Unknown daemon message type 0x${type.toString(16)}`));
  }

  _resolveRequest(command, payload) {
    const active = this._activeRequest;
    if (!active) {
      this.emit('fault', new Error(`Unsolicited response for command 0x${command.toString(16)}`));
      return;
    }
    if (active.command !== command) {
      this.emit('fault', new Error(
        `Response command mismatch: expected 0x${active.command.toString(16)}, received 0x${command.toString(16)}`,
      ));
      return;
    }
    clearTimeout(active.timer);
    this._activeRequest = null;
    active.resolve(payload);
  }

  _handleClose(event = {}) {
    if (this.state === 'closed' || this.state === 'disconnected') return;
    const active = this._activeRequest;
    if (active) {
      clearTimeout(active.timer);
      this._activeRequest = null;
      active.reject(new Error('Daemon connection closed while a request was pending'));
    }
    this._socket = null;
    this._receiveBuffer = new Uint8Array();
    this.state = this._manualClose ? 'closed' : 'disconnected';
    this.emit('disconnect', {
      manual: this._manualClose,
      code: event.code ?? null,
      reason: event.reason || null,
    });
  }
}
