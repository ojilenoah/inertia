# Board Mode: canvas layout and top-level camera

Look at the existing board mode, timeline tracks, magnet toggle and graph
editor first, and reuse them. Then propose a plan before coding.

## Concept
Board mode is a top-down map of all canvases (scenes). Each canvas has a
position and rotation on the board. A new **top-level camera** (separate from
the camera items inside a canvas) travels between canvases. Where canvases sit
on the board determines how the camera, and moving items, get from one to the
next. An **Extend** canvas continues its source's camera over a later timeline
interval; a **Detached** canvas is a new camera position on the board.

## 1. Board appearance
In light mode, the board background is light with a black dot grid.

## 2. Two editing modes (toggle in the board toolbar)
- **Canvas mode:** select, move and rotate whole canvases. Contents move and
  rotate with their canvas.
- **Content mode:** select and edit items on the canvases.

When the magnet is on, canvas rotation snaps to angles (every 15°).

## 3. Canvas types
An Extend continues a selected canvas in time. A Detached canvas is placed
independently on the board.

**Extend canvas:** a continuation of its source on the timeline. It does not
copy items or move the camera. Existing timeline items keep their positions
and appear in the extension for as long as their timeline clips remain active.
Example: an item that spans the boundary stays at the same canvas coordinates.

**Detached canvas:** has its own separate content and can be placed
independently. Its board position relative to other detached canvases determines
the camera path. Items can travel between them.
Example: B is directly left of A. A box in A is animated moving left. It exits
A's left edge and enters B's right edge. The user drags the end of its path,
in board view, to where it should stop inside B.

Motion between canvases is calculated in board coordinates, so it respects
each canvas's position and rotation.

## 4. Camera path and transitions
- The board shows the top-level camera's path from canvas to canvas.
- A time interval between two canvases on the timeline is a **transition**.
- One transition type is **motion**: the camera moves and rotates from A to B.
  Example: if B is rotated 90° relative to A, the camera turns 90° on the way,
  so B ends up upright on screen.
- The transition appears as a track item, and its keyframes and easing are
  edited in the existing graph editor.

## Build order
1. Dot grid and mode toggle
2. Canvas rotation and snapping
3. Extend and detached canvases
4. Camera path and motion transition
5. Items crossing between detached canvases

Ask me about anything ambiguous instead of guessing.

## Board mode controls

**Toolbar**
- Canvas / Content mode toggle
- Magnet (snapping) on/off
- Show/hide camera path
- Preview the camera motion
- Fit all canvases, align the viewport to the selected canvas, and reset viewport
  rotation from the right-click menu

**Adding a canvas**
- Right-click the board or a canvas and choose Extend or Detach.
- Extend: continue the selected source canvas on the timeline without copying
  items or changing its camera position.
- Detached: it's placed where you clicked and can be dragged anywhere,
  including on top of other canvases.

**Selected canvas (Canvas mode)**
- Drag to move; arrow keys to nudge
- Rotation handle above the frame, with a live angle readout
- Exact X and Y fields in the right-click menu; use the round handle above the
  canvas to rotate it
- Magnet on: snap rotation to 15°, and snap edges and centers to other
  canvases. Overlapping is still allowed.
- Duplicate, delete, lock
- A number badge showing its order in the timeline

**Camera path**
- A curved line connects canvas centers in timeline order. Detached transitions
  also show guides between the four corresponding canvas corners.
- Click a segment to set its transition type and duration.
- Drag a point on the line to curve the path.
- Board-move transitions follow that curve and turn the camera to the incoming
  canvas without zooming out. The canvas backgrounds crossfade into the
  incoming design during the second half of the motion; foreground content
  stays sharp and follows the camera path. Preview and export match.
- Easing is edited in the existing graph editor.

## Overlapping detached canvases
Canvases may partly or fully overlap, like a Venn diagram, so the camera only
has to move a little.
- Overlapping never merges or deletes content. Each canvas keeps its own items.
- While the camera is resting on a canvas, only that canvas's items are shown.
- During a transition, both canvases' items are shown, with the incoming one
  on top.
- On the board, the selected canvas comes to the front and the others are
  slightly faded in the overlap.

  ## Separate view (for overlapping canvases)
- A toolbar toggle that temporarily spreads overlapping canvases apart so each
  one is fully visible.
- It's visual only. Real positions, rotations, camera path and animation do
  not change.
- Each canvas keeps its rotation and rough direction from the others. A faint
  outline or connector shows where it really sits.
- Items can be edited while separated. Moving canvases is disabled.
- Toggling off animates everything back into place.

## Focus canvas
- Double-click a canvas, or pick it from the canvas list, to focus it.
- The viewport centers on it, zooms to fit, and rotates to match it, so a
  tilted canvas appears upright. The canvas itself is not rotated.
- Editing works as in normal canvas mode, while staying in board view.
- Other canvases are dimmed and can't be selected by accident. A toggle hides
  them completely.
- Esc or "Back to board" restores the previous board view.
- Previous and next buttons move between canvases in timeline order.

## Canvas list
- A side panel listing all canvases in timeline order, with thumbnail, name,
  type (Extend or Detached) and, for Extend, its source canvas.
- Clicking selects a canvas. Double-clicking focuses it.
- Selecting from the list works even when a canvas is buried under others.