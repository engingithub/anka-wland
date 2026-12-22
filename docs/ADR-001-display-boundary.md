# ADR 001 — Copy-mode prototype and the guest boundary

**Status** — SM149 adopted as the session authority contract. The relay,
IPC and transport design remains proposed. W01 tests the compositor interface.

## Context

Anka64 has a protected C application path and a custom object format. The
initial target is one application on QEMU, with a route to the same application
on hardware. A Linux process, Unix descriptor passing, host pointers and shared
host RAM cannot be prerequisites of the guest API.

## Session authority decision

Use Anka’s SM149 model for identity, delegation, attachment, receipt delivery,
operation settlement and resource accounting. The display service defines
Wayland object lifetimes and recovery policy. It should consume trusted
Anka primitives without creating a parallel grant registry or assuming new
syscalls. The [display mapping](session-design.md#sm149-display-mapping)
records the formal evidence and missing runtime support.

A browser link carries a single authorized attachment in the initial design.
Use `CurrentOnly` for interactive input. Losing the link detaches its exact
route. Removing a member, closing the session and stopping a process each
require separate authority. Reattachment grants no rights by inheritance.

## Proposed relay design

Run a protected Anka64 userspace relay, provisionally named `wlandd`.
The browser owns composition. A host adapter may bridge transport framing
when needed. It keeps no application, surface or pixel ownership state.

```text
Anka64 guest                                        Host
GUI app <-> protected local IPC <-> wlandd <------> stream adapter <-> wland
                                           duplex                     Wasm
```

Use the [protected HTTP service](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/userspace/system/services/net/httpd_socket.c)
as the guest C reference. It uses private buffers and a provisioned socket,
retries would-block and handles short writes. It serves one bounded request
and exits. The relay must instead process both directions throughout a
connection and preserve partial records across scheduling turns. On link loss,
retire the affected wire state while retaining unsettled operations. Start
with one application and one browser attachment per logical session.
A test can launch one instance. Persistent supervision and restart remain open.

1. **Application to relay.** Preserve Wayland request, event and object
   semantics for a supported subset. A small client library submits requests and
   owned pixel data over a protected local channel and receives events.
   Keep STREAM private to the daemon. Bind IDs to the originating client.
   Start with bounded copies and explicit stride, geometry and format.
   A future generator can derive client bindings from pinned Wayland XML.
2. **Relay to transport.** The daemon handles the pool and buffer lifecycle,
   damage copying, conversion, connection routing and STREAM framing.
   Use the existing typed socket operations `srecv` and `ssend` for one
   ordered duplex link. Keep TCP and NIC ownership below the daemon.
   No physical addresses, guest pointers, capabilities or descriptors cross
   that link. Use the same stream contract on QEMU and hardware.
3. **Transport to compositor.** Use the unmodified headless engine for CI and
   a browser for visual testing. Prefer the upstream byte-stream link with
   engine-owned frame callbacks. A WebSocket bridge must either tunnel the byte
   stream into a stream adapter or translate records to WebSocket messages and
   explicitly choose callback ownership. Never generate the same callback twice.

Start in C with AnkaCC2. Keep the IPC and transport contracts independent of
language and compiler. A future Rust implementation can use the same tests
when Anka64 has a suitable Rust toolchain. No Rust port is required now.

## First integration test

Compile the service with AnkaCC2 and feed a fixed synthetic client through a
test-only local interface. Use the W01 headless engine as the peer. Require
the synthetic guest client to acknowledge the returned configure serial,
then have the relay forward two commits across short writes and receive a
frame callback. Disconnect the browser and verify that its route becomes
unusable while the application and logical session remain live.
Compare pixels and event order with W01. Host test code is outside the
deployment path.

The [typed socket implementation](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/os/typed_socket.rs)
admits one endpoint per kernel. Reserve it for the compositor connection.
The application-facing IPC path still needs a separate protected interface.
A synthetic client proves the daemon loop only. Require a separate-process
client test before claiming application isolation.

See [session design](session-design.md) for the state machines, options for
a direct browser connection and checks required before this integration.

## Invariants to prove before a guest service

- Validate geometry, format, offsets, stride, rectangle count and total bytes
  with checked arithmetic before accessing the source. An object ID alone
  authorizes no access. For positive dimensions require stride ≥ 4 × width
  and offset + (height − 1) × stride + 4 × width ≤ owned storage length.
- Keep pending surface state separate from committed state. The first upload
  and resizes cover the full surface. For the initial scale-1, untransformed
  subset use buffer-local damage. Reject unsupported transformations explicitly.
- Snapshot changed rows into charged, bounded storage. Reserve space before
  accepting a commit. If blocked, retain ownership and retry without silently
  discarding damage or partially publishing state. After the final source read,
  release the copy-mode buffer locally. Track frame callbacks independently.
- Account for bytes, records and work at session, owner and global scopes.
  Reserve independent control capacity at creation. Reject malformed records
  and stop the affected stream. Require trusted link-loss evidence or an
  authorized detach. Never replay an old record on a replacement link.
- Retire receipts and settle operations under their original identities.
  Refund retained storage once, only after actual quiescent reclamation.
- Keep a development browser bridge local and explicitly paired with one
  session. Do not expose clipboard, file transfer, DMA, handle backends,
  keyboard keymaps or arbitrary host access in the initial subset.

## Future scope

[Shared desktops and per-window sharing](shared-sessions.md) require decisions
about compositor placement, trusted content selection and input arbitration.
This ADR keeps the initial one-browser scope. Simultaneous viewers need a
separate design review before implementation.

## Consequences and alternatives

Copies cost bandwidth and storage but let the guest reuse a buffer without
waiting for display scanout. A Linux wlandr port would require Linux-specific
socket and descriptor operations. Shared-memory handles require a separate
lifetime, revocation and acknowledgment design and cannot assume that a remote
browser can read FPGA memory. Defer zero-copy and multiple concurrent clients
until the single-client service is proven. Test the guest-facing contract
independently of wland packet encoding to keep host rendering interchangeable.
