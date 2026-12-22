# Future extension — Shared desktops and per-window sharing

**Status** — Design sketch beyond W05. The initial relay still targets one
browser and one application. Neither W01 nor the SM149 formal checks
demonstrate multi-viewer composition or window isolation.

Imagine debugging a program on an Anka64 FPGA. The developer shares a terminal
with a colleague, lets them type, then takes control back. A third participant
can watch the terminal throughout. The developer’s editor, other terminals and
private notifications stay out of both remote views. A classroom demonstration
could instead share the whole desktop with a group of observers.

## One desktop, several views

The [upstream link rules](https://github.com/pithings/wland/blob/9fb5cfc66893e1b58bd9d329e79a0e9cdf6664f1/protocol/STREAM.md#rules)
allow one active engine link. A second tab can take over. Simply broadcasting
the Wayland stream to several compositors would let them make conflicting
decisions about focus, placement, configure serials and callbacks.

Maintain one authoritative scene and one input arbiter. A trusted component
selects the content each viewer may receive before encoding or transmission.
Only the authoritative compositor answers application callbacks. Viewers can
scale or position their local presentation without reconfiguring the application.

```text
Anka64 applications <-> wlandd <-> authoritative compositor
                                          |
                               trusted view selection
                                  /       |       \
                           desktop    terminal    terminal
                            owner     observer   collaborator
```

The first experiment could use a trusted owner compositor and a separate
viewer channel. Losing the owner would end that presentation. A persistent
compositor in a trusted service could survive viewer loss, at the cost of
additional compute, storage and deployment work. Select placement and the
trusted boundary in a later ADR. Upstream’s session profile alone does not
supply per-viewer authorization.

## Membership and control

Use [SM149](session-design.md#sm149-display-mapping) for authenticated
membership, separate attachment lanes, grants, epochs and retirement.
Each viewer has an independently revocable attachment. Keep the shared
desktop identity separate from its viewers and from the compositor process.
The following roles illustrate policy bundles. Each action needs its own
authority check. The names confer no rights by themselves.

| Action | Owner | Observer | Collaborator |
| --- | --- | --- | --- |
| View | Desktop | Granted view | Granted view |
| Pointer and keyboard | May reclaim control | Disabled | Explicit temporary control within the granted view |
| Clipboard or application launch | Separate permission | Disabled | Separate permission, disabled initially |
| Invite, remove or close | With the corresponding administrative grant | Disabled | Disabled |

Start with one active input controller. Require an explicit handoff, display
who has control and provide a local way to revoke it. Check the current
attachment, control grant, target and focus again when dispatching input.
Use `CurrentOnly` receipts. On handoff or disconnect, retire queued stale
events, clear grabs and reconcile held keys and buttons before admitting the
next controller. A viewer reconnects through a fresh authorized attachment
with an advanced epoch. Control never transfers automatically.

## Sharing one window

A window selection is display policy layered on SM149. Its existing abstract
scopes do not define a Wayland window grant. Bind the viewer’s exact route
to a service-owned share record identifying the source application incarnation,
connection and particular toplevel lifetime. Record allowed actions and the
approved surface set. A numeric Wayland object ID or title is insufficient.

- **Select before sending.** Reconstruct the approved window from its own
  surfaces. Cropping the final desktop can expose overlapping private windows.
  Exclude other applications, global input, window lists, titles, clipboard,
  drag-and-drop and private overlays from the viewer stream.
- **Handle related surfaces explicitly.** Start with the selected toplevel
  and approved subsurfaces. Treat new popups, dialogs and other toplevels as
  private until authorized. If the surface tree cannot be isolated, pause
  sharing and clear the remote view. Never fall back to the desktop.
- **Confine control.** Map pointer coordinates into the approved surface,
  check hit targets and reject global shortcuts or keyboard delivery outside
  the selection. A shared terminal can still run commands with its application’s
  privileges. Restricting display access does not sandbox those commands.
- **End the share safely.** On window destruction, permission loss or a
  changed selection, invalidate the old share, stop new delivery and discard
  unsent updates. Require a fresh grant for a recreated window, even if its
  ID is reused. Clear viewer caches and begin a new share with a full approved
  image. Revocation cannot recall pixels a recipient has already received.

Bound queued bytes and work per viewer and across the session. A slow viewer
can resynchronize from a fresh authorized image or disconnect. It must not
hold application buffers indefinitely or stall other viewers. Settle partial
transfers under their original identities and refund storage after actual
reclamation. Reserve independent capacity for revocation and closure.

## Acceptance experiments

1. Share one window with two observers. Move a private window over it, open a
   dialog and raise a notification. Check decoded pixels **and metadata** for
   private markers on both viewer links.
2. Give one observer control. Revoke it between enqueue and dispatch, then
   reconnect and inject delayed input. Verify that no stale action reaches
   the application and that the other observer retains view-only access.
3. Destroy and recreate the selected window using the same numeric ID.
   Require a new selection before any image or input crosses the boundary.
4. Stall one viewer during a partial transfer. Verify that the other viewer
   continues, each application callback fires once, and cleanup stays within
   the selected resource limits.
5. Disconnect the owner and test the chosen compositor-loss policy. Verify
   separately that viewer detach, member removal and authorized logical
   session close have distinct effects.
