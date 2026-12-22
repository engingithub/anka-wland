# anka-wland

A display path for Anka64 programs running on QEMU and, eventually, FPGA hardware.
The initial experiment uses the upstream wland WebAssembly compositor in Node.
It needs neither a Linux relay nor a Wayland display server on the development machine.

The proposed architecture runs `wlandd` as a protected Anka64 service, following
the guest HTTP service model. Applications use a local client interface.
The daemon owns the browser-facing protocol. W01 is its host-side test reference.

**W01 result.** A synthetic client opens a real headless xdg toplevel, paints a
32 × 32 surface, updates one pixel, receives a frame callback and disconnects.
An optional test sends the first populated commit through an Anka64 guest echo
program before handing it to the compositor. The host still authors every request.

- [Investigation, evidence and next milestones](docs/W01-investigation.md)
- [ADR 001 — Copy-mode prototype and the guest boundary](docs/ADR-001-display-boundary.md)
- [Session tracking, event loops and the HTTP service comparison](docs/session-design.md)
- [Executable protocol probe](probes/w01.mjs)

## Next investigation

Prove that one protected service can handle multiple request/reply exchanges
on one connection, including a stalled peer and disconnect. The current HTTP
service handles one request per run. Decide what connection machinery can be
shared before building the guest relay. Neither a production daemon nor a
persistent connection manager is included in W01.

## Reproduce

Use Node 20 or newer with npm. The lockfile pins the tested compositor.
From this checkout run

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

For the optional QEMU path, use a trusted sibling anka-qemu build with
`run.sh`, `build/qemu-out/qemu-system-anka64`, `build/ankald.bin` and
`build/echo.aom`. Its launcher creates a temporary bundle in its own build directory.

```sh
ANKA_QEMU="$(cd ../anka-qemu && pwd)" npm test
```

Expect the extra line `QEMU echo.aom round trip: 4293 bytes` before PASS.
The test fails if the configured guest cannot run or changes a byte.
There is no listening server or browser UI in W01. No other Anka checkout
is needed for the default test.
