// One synthetic app. This fixture only decodes the events used by this probe.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { setImmediate as turn } from 'node:timers/promises';
import { createHeadless } from 'wland/headless';

const cat = (...parts) => Buffer.concat(parts);
function words(...values) {
  const b = Buffer.alloc(4 * values.length);
  values.forEach((v, i) => b.writeUInt32LE(v, 4 * i));
  return b;
}
function string(s) {
  const size = Buffer.byteLength(s) + 1;
  const b = Buffer.alloc(Math.ceil(size / 4) * 4);
  b.write(s);
  return cat(words(size), b);
}
function request(id, opcode, ...args) {
  const payload = cat(...args.map(x => typeof x === 'string' ? string(x) : words(x)));
  return cat(words(id, (8 + payload.length) * 65536 + opcode), payload);
}
const frame = (tag, ...parts) => cat(Buffer.of(tag), words(1), ...parts);
function wire(...requests) {
  const msg = cat(...requests);
  return frame(1, words(msg.length), msg);
}
function record(...frames) {
  const msg = cat(...frames);
  return cat(words(msg.length), msg);
}

const inbound = new TransformStream();
const tx = inbound.writable.getWriter();
const events = [];
let decodeError;
let pending = Buffer.alloc(0);
function receive(chunk) {
  pending = cat(pending, chunk);
  while (pending.length >= 4) {
    const size = pending.readUInt32LE();
    assert(size > 0 && size <= 65536);
    if (pending.length < size + 4) return;
    const msg = pending.subarray(4, 4 + size);
    pending = pending.subarray(4 + size);
    for (let i = 0; i < msg.length;) {
      assert.equal(msg[i], 1, 'expected WIRE');
      assert.equal(msg.readUInt32LE(i + 1), 1);
      const end = i + 9 + msg.readUInt32LE(i + 5);
      assert(end <= msg.length);
      i += 9;
      while (i < end) {
        const id = msg.readUInt32LE(i);
        const op = msg.readUInt16LE(i + 4);
        const n = msg.readUInt16LE(i + 6);
        assert(n >= 8 && n % 4 === 0 && i + n <= end);
        assert(!(id === 1 && op === 0), 'wl_display.error');
        events.push({ id, op, args: msg.subarray(i + 8, i + n) });
        i += n;
      }
    }
  }
}
const scene = await createHeadless({
  link: { readable: inbound.readable, writable: new WritableStream({
    write(chunk) {
      try { receive(chunk); } catch (e) { decodeError = e; throw e; }
    },
  }) },
  frameInterval: 0,
});
async function send(bytes) {
  // Split the prefix, then the payload. The last chunk can span several records.
  await tx.write(bytes.subarray(0, 2));
  await tx.write(bytes.subarray(2, 7));
  await tx.write(bytes.subarray(7));
  await turn();
  if (decodeError) throw decodeError;
}
function event(id, op) {
  const found = events.find(e => e.id === id && e.op === op);
  assert(found, 'missing event ' + id + '/' + op);
  return found.args;
}
function bind(name, version, id) {
  for (const e of events.filter(e => e.id === 2 && e.op === 0)) {
    const b = e.args;
    const n = b.readUInt32LE(4);
    if (b.toString('utf8', 8, 7 + n) !== name) continue;
    assert(b.readUInt32LE(b.length - 4) >= version);
    return request(2, 0, b.readUInt32LE(), name, version, id);
  }
  assert.fail('missing global ' + name);
}

try {
  await send(cat(record(frame(3)), record(wire(request(1, 1, 2), request(1, 0, 3)))));
  event(3, 0); // wl_display.sync completed
  await send(record(wire(
    bind('wl_compositor', 4, 4), bind('wl_shm', 1, 5), bind('xdg_wm_base', 1, 6),
    request(4, 0, 7), request(6, 2, 8, 7), request(8, 1, 9),
    request(9, 2, 'Anka64 W01'), request(7, 6),
  )));
  const serial = event(8, 0).readUInt32LE();
  assert.equal(scene.windows().length, 0);
  const width = 32, height = 32;
  const rgba = Buffer.alloc(width * height * 4, Buffer.of(17, 99, 221, 255));
  const pool = request(5, 0, 10, rgba.length);
  const pixels = (x, y, w, h, data) => frame(2, words(7, width, height, 1, x, y, w, h), data);
  const commit = (x, y, w, h) => wire(request(7, 1, 11, 0, 0),
    request(7, 9, x, y, w, h), request(7, 6));
  let first = record(
    wire(request(8, 4, serial)),
    frame(5, words(1, pool.length), pool, words(0)), // FDMSG shm_pool, no host fd
    wire(request(10, 0, 11, 0, width, height, width * 4, 1)),
    commit(0, 0, width, height), pixels(0, 0, width, height, rgba),
  );
  if (process.env.ANKA_QEMU) {
    const result = spawnSync('./run.sh', ['--application', '--input', '-', 'build/echo.aom'],
      { cwd: process.env.ANKA_QEMU, input: first, timeout: 30000 });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr.toString());
    assert.deepEqual(result.stdout, first);
    first = result.stdout;
    console.log('QEMU echo.aom round trip:', first.length, 'bytes');
  }
  await send(first);
  assert.equal(scene.windows().length, 1);
  const check = () => assert.deepEqual(Buffer.from(scene.surfacePixels(1, 7).data), rgba);
  check();
  const patch = Buffer.of(240, 20, 40, 255);
  await send(record(wire(request(7, 3, 12)), commit(3, 5, 1, 1), pixels(3, 5, 1, 1, patch)));
  patch.copy(rgba, (5 * width + 3) * 4);
  check();
  assert(!events.some(e => e.id === 12));
  scene.tick(123);
  await turn();
  event(12, 0); // wl_surface.frame callback, separate from buffer release
  await send(record(frame(4)));
  assert.equal(scene.windows().length, 0);
  assert.equal(pending.length, 0);
  console.log('PASS registry, configure, 32x32 RGBA, one-pixel update, frame callback, close');
} finally {
  scene.dispose();
}
