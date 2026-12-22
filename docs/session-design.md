# Display sessions and the Anka64 service model

**Status** — Design investigation after [W01](W01-investigation.md). Only the
headless exchange and optional QEMU echo path have run. SM149 supplies the formal authority
contract. Its display integration, protected IPC, WebSocket endpoint and
guest daemon remain proposed.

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

## SM149 display mapping

The common authority model comes from Anka’s SM149 formal checkpoint of
2026-12-22. Keep transport mechanics and Wayland protocol state in the relay.
Use the trusted session service for authority decisions. A TCP connection,
STREAM ID, process slot or browser-supplied epoch alone proves no authority.

| Display concept | SM149 scope and policy |
| --- | --- |
| Desktop | An exact logical session with its own lifecycle. Admission, removal and session closure require independent administrative rights. |
| Application and browser participants | Each admitted membership binds a verified stable subject to one session. Check the acting process or peer incarnation separately. A new process cannot claim an old process’s pending results. |
| Browser connection | A lane belonging to the browser membership. An attached route binds the session, membership, lane, epoch, transport incarnation and authenticated actor. |
| Keyboard and pointer input | A binding from the browser member to the intended application member, with target consent, exact receiver endpoint, event kind and scoped grants. Select `CurrentOnly` when creating the binding. |
| Pixel transfer | A route-bound operation with its own requester, service owner, identity and reserved resources. The transfer cannot move to another route. |
| Buffers and queues | Retained resources with exact allocation and accounting identities. Track surface state, pending damage, callbacks and client-visible buffer release separately. |

### Browser loss and reattachment

1. **Attach.** Admit the members, authenticate the actor and authorize a
   fresh transport. Start one lane at epoch one. Refuse takeover while
   attached, even though upstream wland supports replacing a tab.
2. **Detach.** Accept an authorized detach or authenticated loss of the exact
   link. Receive EOF alone is insufficient. Stop accepting new work for that
   route and notify affected clients. Passthrough loses the compositor’s
   Wayland objects and app connections. Membership and application processes
   can survive. The application must handle display loss to remain running.
3. **Reattach.** Check the exact detached lane, current membership, actor,
   fresh transport, grants and quota. Advance the epoch without wrapping.
   Reject delayed disconnects and events from the previous link. Recreate
   protocol connections, registry bindings, surfaces and configuration,
   then send a full first image. Never reuse a STREAM connection ID within
   a daemon run or append an old write suffix to a new connection.
4. **Remove or close.** Removing one membership disables its routes without
   affecting other memberships. An authorized logical close permanently
   disables new data admission and delivery for this session. Neither
   operation grants process termination rights. Collect only after authorized
   retirement of child records and quiescence of outstanding work.

For example, suppose a click was queued at epoch 7 and the same user
reattaches at epoch 8. The old click keeps its original receipt. Check
the exact origin again at delivery and retire the stale click by explicit
discard. It must never reach the replacement desktop. The receipt cannot
be relabeled, consumed twice or switched to `RetainOriginal` on dequeue.
Native event admission and current receive authority remain independent checks.

Upstream’s [STREAM profiles](https://github.com/pithings/wland/blob/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1/protocol/STREAM.md#rules)
describe where composition runs. Its session profile keeps a compositor
in the relay. SM149 can preserve logical membership in either profile,
but cannot restore a lost browser’s pixels or protocol objects.

### Future shared sessions

The [multi-viewer proposal](shared-sessions.md) extends the single-browser
design with independent viewer attachments, one authoritative compositor
and per-window access rules. Removing a viewer need not end the desktop
or another viewer’s presentation.

### Settlement and resource ownership

A cancel request needs an exact operation grant. Only the owning service can
confirm that no effect occurred after quiescence. A committed prefix remains
part of the outcome if commit wins a race with cancellation. Detach or close
cannot erase that work. Service death recovery needs its own authorization
and remains open. Readback requires an independent grant and the original
live requester.

Reserve records, bytes and work under explicit session, owner and global
limits. Reserve control capacity independently so an authorized close can
proceed even when data queues are full. Attempted work remains charged.
Returning a client buffer after copying, discarding a receipt and refunding
an allocation are distinct actions. Refund once against the exact token
only after actual quiescent reclamation.

### Verification boundary

The local Anka packet contains `docs/SESSION_AUTHORITY.md`,
`docs/SESSION_AUTHORITY_VERIFICATION.json` and the SM149 Kleis families.
These files were untracked at review time on top of Anka `e5e90da4`.
The contract document’s SHA-256 was
`a1cc0b3db5a2bc6270b9c3a9e5d947cdfac7479fbff943a1eacee0b3bed80496`.
Use a checkout containing the packet to repeat the check from the Anka root.

```sh
bash scripts/check-anka110-session-authority.sh
```

The local run passed 8 runner tests, 373 positive witnesses and 373
explicitly disproved hostile witnesses across nine families, including
the restricted NE147 projection. These checks cover formal transitions.
They do not prove a concurrent implementation, scheduler fairness, trusted
browser authentication or display service behavior.

NE147’s existing terminal binding covers a controller and application.
Its scalar occurrence replies alone cannot establish an attachment epoch.
A trusted receipt ledger or equivalent protected binding and cursor must
preserve origin. The SA148 signal adapter addresses a separate terminal
integration. Persistent HTTP and wlandd are future consumers of SM149.
Neither belongs on the critical path for nano.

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

Review the trusted Anka runtime against these requirements. Track missing
primitives upstream without assuming new syscall rights or implementing an
independent session manager in wlandd.

1. Identify who authenticates the browser and application, provisions grants
   and binds the exact endpoint. Confirm the protected application allowlist.
2. Demonstrate repeated duplex exchanges under short writes and backpressure.
   Require a wakeup or terminal outcome on failure without busy polling.
3. Detach during a partial transfer, then reattach. Inject old input, a
   delayed close and a stale completion after process-slot reuse. Verify
   no delivery to the replacement and exact settlement of the old operation.
4. Exhaust ordinary capacity and exercise authorized close using the reserved
   control budget. Check duplicate close, receipt retirement, quiescence
   and one refund per reclaimed allocation.

Keep standalone codec experiments separate from runtime acceptance. The
[roadmap](W01-investigation.md#bandwidth-and-next-decisions) records the
subsequent guest and QEMU integration tests.
