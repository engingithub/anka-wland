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
- [SM149 display sessions, event loops and the HTTP service comparison](docs/session-design.md)
- [Peer closure and broken writes](docs/peer-closure.md)
- [Future extension — Shared desktops and per-window sharing](docs/shared-sessions.md)
- [Executable protocol probe](probes/w01.mjs)

## Session authority and the next step

The display design adopts Anka’s **SM149** session authority model. A browser
disconnect ends the live compositor connection. The logical session and its
memberships can survive. A replacement browser must establish a fresh,
authorized attachment and rebuild its Wayland state.

SM149 is a formal contract. W01 exercises the compositor independently.
Before W02, check the trusted runtime interfaces against the
[display integration criteria](docs/session-design.md#before-w02).
The guest daemon, protected client IPC and live browser link remain future work.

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
