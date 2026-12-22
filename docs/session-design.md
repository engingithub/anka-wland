# Display sessions and the Anka64 service model

**Status** — Design investigation after [W01](W01-investigation.md). Only the
headless exchange and optional QEMU echo path have run. Session management,
protected display IPC, a WebSocket server and the guest daemon are proposals.

## How existing Wayland applications use wland

On Linux, start the [upstream server](https://github.com/pithings/wland/tree/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1#readme)
with `npx wland`, open its URL, then run an application in another shell,
for example `npx wland run foot`. The launcher sets the display environment.
The application speaks Wayland over a local socket. The native relay
intercepts descriptor and buffer operations and carries requests and events
over a separate link. In passthrough mode the browser is the compositor.
The Docker demo can use the session profile, which changes where composition runs.

For Anka64, retain the useful split. A small client library exposes a Wayland
subset over protected local IPC. Start with registry discovery, xdg toplevels,
copy-mode buffers, damage, commit and callbacks. The client acknowledges
configure serials. The relay routes those messages and owns the local buffer
transfer. The compositor decides placement, focus and input routing. This
does not imply Linux binary compatibility or a port of GTK or libwayland.
A convenience GUI API can be layered above the client library later.

### Who runs which event loop?

| Owner | Work |
| --- | --- |
| Application or toolkit | Dispatch incoming events to listeners, acknowledge configure, draw and commit, handle input and close. A low-level client can use a dispatch loop. A toolkit can integrate dispatch into its own main loop. |
| Guest relay | Service local requests, incoming compositor events and partial outgoing writes fairly. Track object lifetimes and pending commits. Stop accepting work when queues fill. A blocked writer must still allow incoming control events and cleanup. |
| Browser | The upstream client installs input handlers and drives the engine from requestAnimationFrame. Its canvas and window manager present the scene. W01 instead disables the headless clock and ticks once to test callback order. |

See the [Wayland client API](https://wayland.freedesktop.org/docs/html/apb.html),
[upstream relay](https://github.com/pithings/wland/blob/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1/server/src/relay.zig)
and [browser client](https://github.com/pithings/wland/blob/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1/lib/client.ts).

## What HTTP already demonstrates

The existing HTTP examples show how to run a protected application against
provisioned transport. They do **not** implement persistent HTTP service,
a multi-connection listener or application session tracking.

| Component reviewed | Lifetime and state |
| --- | --- |
| [httpd.c](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/userspace/system/services/net/httpd.c) | One legacy shared-buffer IPC transaction, a completion notification, then exit. |
| [httpd_protected.c](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/userspace/system/services/net/httpd_protected.c) | One finite input image, one response, then exit. |
| [httpd_socket.c](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/userspace/system/services/net/httpd_socket.c) | Accumulates up to 1,024 bytes through the first header terminator. Retries would-block and short sends, then frees the reply and exits. No loop over subsequent requests. |
| [tcp_session.c](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/userspace/system/services/net/tcp_session.c) and [TCP replay driver](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/os/compiler_retry/service/frame_port/tcp.rs) | The guest computes transitions. The driver maintains the checkpoint, FIFO, FIN and budget across frames. Its served flag rejects a second serve_http invocation. |

A TCP checkpoint tracks delivery. HTTP keep-alive would allow more requests
on that connection. An application identity spanning connections would
require another mechanism. A display session also needs object, buffer and
event lifetimes even if the TCP connection never changes.

## Connection and session design to investigate

Start with one browser link and one protected client. Keep the relay process
lifetime separate from the lifetime of each link and client.

| Scope | Proposed state and cleanup |
| --- | --- |
| Transport | Endpoint ticket, queue budgets, read cursor, outstanding write suffix, EOF and cancellation. Close or cancel the ticket and refund reservations once. |
| Browser link | Fresh generation, negotiated transport, decoder state, connection-ID allocator and active clients. In passthrough mode a lost engine ends its client connections. |
| Application | Process incarnation, browser generation, nonzero STREAM connection ID, local event queue and quota. Detach on exit and drop stale replies. |
| Per-client objects | Object ID and interface version, surface pending and committed state, pool references, damaged regions and outstanding callbacks. Validate ownership before each access. |

Proposed relay states are **waiting → active → closing → waiting**. During
closing, invalidate the old generation before accepting a replacement. Stop
new commits, cancel unfinished writes, release outstanding source references,
notify local clients and reclaim charged storage. A repeated close must be
harmless. Never reuse a STREAM connection ID within a daemon run. Keep
Wayland object IDs scoped to a single client and follow their own reuse rules.

Upstream allows a new browser to take over the link. The initial prototype
can reject a second browser while one is active. If takeover is added, tear
down the old session before exposing a new one. A browser reload in
passthrough mode loses compositor state. Upstream's **session profile** keeps
the compositor in the relay and lets a viewer reconnect. That is a different
deployment and is outside the first Anka64 implementation. See the
[STREAM rules and profiles](https://github.com/pithings/wland/blob/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1/protocol/STREAM.md#rules).

## Does Anka64 need WebSockets?

For early tests, the engine accepts an ordered byte stream. A development
host can adapt it for the browser. For a browser connecting directly to the
board through the standard wland WebSocket client, the guest needs a
WebSocket endpoint. The browser assets also need to be served somewhere.

Evaluate a reusable userspace [WebSocket implementation](https://www.rfc-editor.org/rfc/rfc6455.html)
with an HTTP Upgrade handshake, bounded binary fragmentation and reassembly,
client masking checks, ping/pong and close. An upgrade must retain the live
endpoint and bytes already read beyond the HTTP headers. Today's one-shot
HTTP application has no such handoff. Decide whether the daemon handles
the handshake on its own provisioned endpoint or a listener transfers it.
The latter needs an explicit authority and lifetime contract.

The upstream native WebSocket relay handles frame callbacks itself. On the
byte-stream path the engine handles them. Choose one owner for each transport.
A copy-mode buffer release means the relay has finished reading client memory.
It says nothing about presentation. W01 exercises only the stream callback path.

## When a writer loses its peer

See [broken writes and peer closure](peer-closure.md) for the non-POSIX
proposal, existing test evidence and remaining cases. The connection layer
must distinguish backpressure, receive EOF and permanent transmit failure.

## Before W02

1. Trace a protected endpoint through provisioning, scheduler readiness, RX
   delivery, TX draining and cancellation. Determine how to wait for either
   local IPC or socket progress without exhausting the dispatch budget.
2. Run two request/reply exchanges with a peer-selected second value before
   either side exits. Force short transfers, split headers, coalesced messages,
   would-block, queue saturation and a disconnect mid-record.
3. Reconnect with a new generation, reuse a process slot, and inject a delayed
   reply. Require zero stale delivery, no double release and restored quotas.
   Test both client-first and browser-first shutdown.
4. Specify candidate Kleis invariants for isolation, non-amplification of
   authority, atomic commit, bounded storage and eventual cleanup under
   explicit scheduling assumptions. No formal verification is claimed here.
5. Decide which operations merit a shared Anka userspace connection library
   for HTTP and the relay. Keep WebSocket framing, Wayland object tracking
   and display policy outside the common connection lifecycle. Record the
   result before committing to a new kernel API.
