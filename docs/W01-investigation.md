# W01 — Can an Anka64 program drive wland?

**Yes at the protocol boundary.** A host-generated exchange reached the upstream
Wasm compositor without a Linux relay. The available QEMU application console
can replay a finite binary record. It cannot carry the live configure, frame
and input exchange. Use the same engine as an independent oracle for the
Anka64 guest relay. Session authority follows the later
[SM149 design](session-design.md#sm149-display-mapping).

## Evidence and reproducibility

| Component | Investigated revision or artifact |
| --- | --- |
| [wland sources](https://github.com/pithings/wland/tree/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1) | `9fb5cfc6` for the protocol and implementation review |
| Tested npm package | `wland@0.1.0-261208-e72f4c9` on Node 20.19.6, package integrity in [lockfile](../package-lock.json) |
| Tested wland.wasm SHA-256 | `d0fb4889ca4a79dc41e28295a2af4e044847070d8ca1299c2b229c89df45ab9f` |
| [Anka](https://github.com/engingithub/anka/tree/e5e90da4123c145ccdb390f53cf658be438dd48b) | `e5e90da4` plus local changes, including os.rs. Source review only. |
| [anka-qemu](https://github.com/engingithub/anka-qemu/tree/d4872d5f0c4d9cf5cfd35d9ef82700ee40644bb8) | `d4872d5f`, existing local build, no rebuild |
| Tested echo.aom SHA-256 | `265476b8a6ec25fc3728c0bd96088f2c1e65909160abdbc54efb7ac59b9a1097` |

The published package and reviewed upstream HEAD differ. STREAM v2 has no
version handshake. Keep the package pinned, retest before upgrading and
record the XML revision used for generated bindings. The pre-existing QEMU
binaries were tested as found. Their exact source provenance was not established.

## What ran

The [probe](../probes/w01.mjs) creates a headless scene with a real byte-stream
link. It splits the length prefix and payload across writes and combines two
records in a single chunk. The reverse reader checks record boundaries and
decodes the WIRE events needed for this exchange.

1. Open connection 1, request the registry and wait for sync completion.
   Look up advertised names dynamically. Bind wl_compositor v4, wl_shm v1
   and xdg_wm_base v1.
2. Create wl_surface 7, xdg_surface 8 and xdg_toplevel 9. Commit without
   a buffer. Check that no window is mapped yet. Acknowledge the actual
   xdg_surface.configure serial before attaching pixels.
3. Model a 4,096-byte pool, create an XRGB8888 buffer, attach, damage and
   commit. Supply already converted opaque RGBA. Assert one mapped window
   and exact equality of all 4,096 surface bytes.
4. Request a frame, change pixel (3, 5), and compare the entire surface again.
   Verify that the callback arrives only after ticking the compositor. Close
   the connection and verify the window disappears.

The optional QEMU run inserted [echo.c](https://github.com/engingithub/anka-qemu/blob/d4872d5f0c4d9cf5cfd35d9ef82700ee40644bb8/examples/echo.c)
between the producer and the engine for step 3. All **4,293 bytes** survived,
crossing the fixture's 4,096-byte read size. Both modes passed. The guest
echoes the host's record and exits. It does not originate Wayland requests,
receive a live reply, convert pixels or exercise a guest display driver.
The test checks the surface backing bytes, not browser screenshots, actual
scanout, input devices or FPGA behavior.

## Wire contract

The [Wayland wire specification](https://wayland.freedesktop.org/docs/html/ch04.html)
defines aligned requests, object IDs and out-of-band descriptor arguments.
The browser link uses a separate [STREAM v2 envelope](https://github.com/pithings/wland/blob/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1/protocol/STREAM.md).
Use passthrough mode. Upstream's session profile has a different compositor
placement and is outside this experiment.

| Layer | Contract for the first implementation |
| --- | --- |
| Byte stream | Little-endian u32 message length followed by packed frames. Allow splits and coalescing. Upstream accepts 1 byte through 256 MiB. Apply a smaller configurable budget before allocating. |
| WebSocket | One binary message contains the packed frames without the stream prefix when using the native WebSocket link. |
| STREAM | A one-byte tag precedes unaligned little-endian fields. Keep connection IDs separate from client object IDs. Support CONN_OPEN, WIRE, FDMSG for shm_pool, BUFFER and CONN_CLOSE first. |
| Wayland | WIRE carries complete aligned messages. Word one identifies the object. Word two packs size in the high 16 bits and opcode in the low 16. Use the little-endian peer representation for this prototype. |
| Pool | FDMSG kind 1 carries create_pool with no fd bytes and empty auxiliary data. Retain the actual storage locally. Pool destruction must respect live buffer references. |
| Pixels | Send commit WIRE before BUFFER. Copy only the specified rows, without stride padding. Convert little-endian BGRX to RGBA with alpha 255. Preserve premultiplied alpha when adding ARGB support. |
| Completion | Copy-mode release belongs to the relay after copying. The byte-stream engine handles frame callbacks on tick. Handle-mode ACK is a different lifetime contract. |

The tiny fixture intentionally handles one known conversation. A production
adapter must handle ping/pong, close, delete_id and reuse, errors, unsupported
events, partial writes and bounded decoding. The upstream compositor advertises
more globals than the prototype supports. Bind only tested interfaces.
Keyboard support later requires a policy for FDMSG keymaps. Pixel uploads
carry application-rendered content. The compositor does not turn text into
application pixels automatically.

## What Anka already provides

Paths below refer to the revisions above. Anka's local os.rs had additional
changes during inspection. Check the actual build when integrating.

- [aom.rs](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/aom.rs)
  defines Anka Object Module v6. The v7 in the QEMU diagnostic profile is
  the protected frame manifest. Loading an object does not confer authority
  over another application's pixel storage.
- [os.rs](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/os.rs)
  implements SYS_SEND_CAP. The protected application dispatch and
  [application run policy](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/os/application_run.rs)
  do not expose that path to the linked console application. Do not design
  around a presumed page-sharing service.
- [typed_socket.rs](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/os/typed_socket.rs)
  is the best candidate for an ordered copy channel. It has scoped endpoint
  tickets, delivery and TX drain methods, partial transfers, AGAIN and FIN.
  The inspected code limits each call to 1,024 bytes with default queues of
  1,024 bytes per direction and a 64 KiB policy ceiling. The 4,293-byte
  record requires at least five sends. Drain incrementally to avoid deadlock.
- [socket_stream.rs](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/dev_runner/socket_stream.rs)
  replays two input fragments within a combined 1,024-byte budget. A live
  display needs a refillable adapter. Verify AnkaCC2 bindings, provisioning,
  dispatch accounting and cancellation before selecting this path.
- [QEMU kernel bridge](https://github.com/engingithub/anka-qemu/blob/d4872d5f0c4d9cf5cfd35d9ef82700ee40644bb8/bridge/src/kernel.rs)
  calls run_development_console_stepped. Input is frozen at launch and output
  becomes readable after successful completion. The [run profile](https://github.com/engingithub/anka-qemu/blob/d4872d5f0c4d9cf5cfd35d9ef82700ee40644bb8/docs/run-profiles.md)
  can tighten the 65,536-byte console caps. Raising a buffer limit cannot
  make this path interactive. Keep the console separate for diagnostics.

## Bandwidth and next decisions

A single uncompressed rectangle costs 37 bytes of BUFFER metadata plus four
bytes per pixel, before WIRE and record framing. A 640 × 480 redraw is
1,228,800 pixel bytes. At 30 redraws/s that alone requires 295 Mbit/s.
Even 100 Mbit/s Ethernet tops out near 10 such redraws/s before overhead.
At 115,200 baud with 8N1, the W01 first record takes about 373 ms one way.
A 64 × 64 tile takes at least 1.42 s at that rate. These are arithmetic
bounds, not benchmarks. Use UART for bring-up and sparse changes. Measure
dirty area, queued bytes, end-to-end latency and lost links before
choosing compression or a board link.

| Milestone | Exit test |
| --- | --- |
| Before W02 | [Review SM149 runtime readiness](session-design.md#before-w02). Identify trusted provisioning, receipt provenance, operation custody and reserved control capacity. Verify repeated duplex exchanges and stale-event rejection. |
| W02 | Build the guest C relay core and test its bounded incremental codec with a synthetic client. Exercise split records, malformed lengths, padded stride, channel conversion and short writes. Use W01 as the reference. |
| W03 | Provision a live typed stream in the Anka development runner. Have the relay forward a real configure to the synthetic client, return its acknowledgement, update the surface twice and handle callbacks and disconnect. |
| W04 | Connect a separate protected application through local IPC. Test scoped grants, buffer reuse, independent member removal and stale IDs. |
| W05 | Carry the same exchange through QEMU and a browser. Compare transcripts with the runner, exercise authorized reattachment and a full redraw, and reject old-epoch input before qualifying hardware. |

Beyond W05, [shared desktops and per-window sharing](shared-sessions.md)
are optional research topics. They do not block the single-client relay.

See [ADR 001](ADR-001-display-boundary.md) for the proposed guest service.
No upstream code or binaries are vendored. Review the upstream
[license split](https://github.com/pithings/wland/blob/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1/LICENSE)
before distributing a bundled browser build.
