# Broken writes and peer closure in Anka64

**Recommendation for investigation.** Give a writer a synchronous, endpoint-specific
terminal result and wake any waiter when further progress becomes impossible.
Keep the process alive. A POSIX signal subsystem is unnecessary for this contract.
The names below describe proposed semantics. They do not allocate syscall numbers,
change Anka, or imply that live socket waiting already exists.

## Why this matters

A browser can disappear between two short writes of one pixel record.
Retrying forever strands the relay. Terminating the process loses the ability
to clean up other work. Resending the suffix to a replacement browser corrupts
the new stream. The relay needs to know which connection failed and whether
any additional bytes were accepted.

Unix pipe writers can receive SIGPIPE when all readers disappear. Linux also
supports MSG_NOSIGNAL for socket sends, leaving the synchronous EPIPE error.
These are separate policy choices. See [pipe(7)](https://man7.org/linux/man-pages/man7/pipe.7.html)
and [send(2)](https://man7.org/linux/man-pages/man2/send.2.html). A future
compatibility layer could map native results to Unix conventions where needed.

## Existing evidence

Reviewed Anka at `e5e90da4` with local changes including os.rs. These are
distinct interfaces. General IPC facilities are precedents for the design,
not assumed capabilities of protected C applications.

| Path | Observed behavior |
| --- | --- |
| [Typed socket](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/os/typed_socket.rs) | A positive send accepts a prefix into a bounded local queue. It cannot establish delivery. A full queue returns SOCKET_AGAIN (−2). A drained receive after FIN returns 0 for a valid nonempty request. FIN leaves the other direction independent. |
| Same endpoint after cancellation | Cancellation removes the endpoint and refunds storage on success. If dispatched, a subsequent socket copy with no endpoint returns the generic failure (−1), also used for invalid spans or rights. No distinct peer write failure is exposed. The bounded runner can terminate the run separately. |
| [Application policy](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/os/application_run.rs) | Socket exit checks for drained TX. Define a failure cleanup path before adding live disconnects so that a dead peer cannot prevent orderly exit. The existing shutdown syscall is gated to the Select path. |
| [Keyed IPC](https://github.com/engingithub/anka/blob/e5e90da4123c145ccdb390f53cf658be438dd48b/src/anka64/os.rs) | SYS_SEND_KEY distinguishes invalid or non-live destinations (1) from mailbox full (2). Exact-peer SYS_RECV_WAIT can complete with PeerDied after quiescence. A process identity and a transport endpoint have different lifetimes. |

## Proposed contract

| Condition | Writer or waiter action |
| --- | --- |
| Positive accepted count | Advance exactly that far. A later failure cannot retract that count or guarantee peer delivery. |
| Temporary backpressure | Preserve the suffix. Wait for writable, terminal, or cancellation state. Keep servicing incoming events. |
| Orderly remote FIN | Drain buffered input before EOF. Continue sending while the write side remains open. A zero-length read is no EOF test. |
| Permanent transmit failure | On a valid live endpoint, report a terminal write status such as TX_CLOSED. Accept zero new bytes. Subsequent nonempty sends on that incarnation fail without retry. |
| Reset or fatal link failure | Mark both directions terminal, stop new transfers and wake readers and writers. Report the failure separately from orderly EOF. |
| Revoked or stale authority, invalid buffer | Reject through the existing validation path. Do not expose another owner's endpoint state or infer peer death from a failed check. |

A live adapter must report transport failure against the exact endpoint ticket.
Latching terminal state and registering a wait must be coordinated so a close
between checking and sleeping cannot be lost. Terminal state takes precedence
over queue exhaustion. A waiter must recheck state after waking. Charge and
release pending bytes once, including bytes already handed to the transport.
Discard or account for any undeliverable suffix before reclaiming the endpoint.
Keep terminal status observable until acknowledged or the owner is torn down.
Reject delayed completions from the old incarnation.

TCP allows independent half-closes under [RFC 9293 §3.6.1](https://www.rfc-editor.org/rfc/rfc9293.html#section-3.6.1).
A future one-way pipe could report terminal writes when the last reader goes
away. The WebSocket layer has its own rule under [RFC 6455 §5.5.1](https://www.rfc-editor.org/rfc/rfc6455.html#section-5.5.1).
After sending Close, send no more data frames even if TCP still accepts bytes.

## How this fits SM149

Endpoint failure reports transport progress. SM149 governs who may change a
session and how operations settle. The SA148 signal adapter leaves SIGPIPE
outside its selected subset. The proposed TX_CLOSED result still requires
a concrete socket contract and implementation.

- A failed write ends progress on that transmit path. Neither that result
  nor receive EOF alone proves loss of the whole attachment. An authorized
  detach or authenticated whole-link loss applies only to the exact current
  route. A stale transport cannot detach its successor.
- On browser loss, stop using the old passthrough connections. Keep the
  logical session and unaffected memberships alive. A new transport needs
  fresh authorization, a later epoch, fresh protocol state and a full image.
  Never transfer a partially sent record to the new link.
- Keep the original operation in custody until its owner settles it. Preserve
  the accepted prefix without claiming peer delivery. A cancellation request
  alone cannot establish zero effect. Terminal socket status and client
  buffer release do not establish that retained storage can be refunded.
- An application exit invalidates that incarnation’s access. Membership
  removal and session closure are independent authorized transitions.
  Neither follows automatically from an endpoint error.

See [SM149 display mapping](session-design.md#sm149-display-mapping) for
authority, receipt delivery and reclamation rules.

## Verification and missing tests

Ran these existing filters against the local Anka checkout with a separate
Cargo target directory. All 21 selected tests passed (16 plus 5).

```sh
cargo test --locked --offline --lib -- s1_socket_ peer_died recv_wait
cargo test --locked --offline --lib -- send_key
```

They exercise half-close, backpressure, ownership, cancellation, quotas and
exact-peer IPC. They do not establish a live reset or the proposed TX_CLOSED
result. Before selecting an ABI, add explicit tests for the following cases.

1. Fill TX, block the producer, then fail the link. Wake once with a terminal
   outcome even with zero remaining capacity. Repeat with failure just before
   wait registration.
2. Fail after accepting a prefix. Verify no duplicate bytes, no false success
   for the suffix, no indefinite drain, and complete quota recovery.
3. Drain RX after FIN, then send a reply. Separately reset the transport and
   verify that both directions terminate.
4. Cancel and rebind, then deliver a stale failure. Verify that the replacement
   stays live. Verify that invalid spans or revoked authority cannot query its state.
5. Close one local client while another progresses. Then drop the shared browser
   link during a commit. Check that the session stays open, that the original
   operation settles exactly once and that delayed errors cannot affect a
   newly authorized attachment.
