// The board's model: Claude's (or a skill pack's) [[canvas:…]] and [[draw:…]]
// markers build a diagram of named building blocks, and the ported Curzor
// layout (shared/canvas/canvasLayout.ts) turns it into Excalidraw skeletons.
//
// The marker rules are ported from the Mac app's bridge (bridge/src/canvasStore.ts),
// without its files, screenshots, live screen, user shapes or Obsidian export:
//   - [[canvas:new board LAYOUT DIRECTION|Title]] starts a fresh board;
//     screenshot and live backgrounds, and [[canvas:open N]], don't exist on the web.
//   - A building block written again is the same one (a relabel), never a
//     copy, so replaying held-back text after an interrupt draws nothing twice.
//   - A draw (or layout) marker with no board open opens a default one
//     (flowchart, top to bottom, no title), so nothing the tutor writes is lost.
//   - A board that was just opened (or cleared) shows its title on its own.
//
// `hidden` is kept from the Mac model: there the bridge applied markers as
// Claude streamed them and hid what the voice never reached. Curzor Voice's
// turn player only applies a marker when the voice reaches it, so nothing is
// hidden today; the rules that depend on it (a sequence's carry-on, a node's
// arrows waiting for it) are kept so both apps treat markers the same way.

import { parseCanvasMarker, parseDrawMarker, type CanvasDirection, type CanvasLayoutKind, type CanvasMarker, type DrawMarker } from "../../../shared/markers/canvasMarkers";
import {
  claudeElementId,
  edgeName,
  layoutCanvas,
  titleElementId,
  type CanvasDiagram,
  type CanvasEdge,
  type CanvasExtra,
  type CanvasNode,
  type ElementSkeleton,
} from "../../../shared/canvas/canvasLayout";
import type { BoardController, BoardSummary } from "../contracts";

/** Written, but not drawn (see the note at the top). */
type ElementState = { hidden?: boolean };

type BoardNode = CanvasNode & ElementState;
type BoardEdge = CanvasEdge & ElementState;
type BoardExtra = CanvasExtra & ElementState;

type Board = {
  /** "" for the default board a draw marker opens (no title is drawn). */
  title: string;
  layout: CanvasLayoutKind;
  direction: CanvasDirection;
  nodes: BoardNode[];
  edges: BoardEdge[];
  extras: BoardExtra[];
  nextNodeOrder: number;
  /** Bridge-made names (_n1 notes, _h2 highlights, _i3 items) count up from here. */
  nextExtraNumber: number;
};

/** The layout's title look (canvasLayout keeps these private), for a title shown on its own. */
const titleFontSize = 28;
const excalifontFamily = 5;
const titleStrokeColor = "#1e1e1e";

function makeBoard(title: string, layout: CanvasLayoutKind, direction: CanvasDirection): Board {
  return { title, layout, direction, nodes: [], edges: [], extras: [], nextNodeOrder: 1, nextExtraNumber: 1 };
}

/** What a draw marker opens when no board is open yet. */
function makeDefaultBoard(): Board {
  return makeBoard("", "flowchart", "down");
}

/** The marker's kind, the word after "[[" ("canvas", "draw"), or null. */
function markerKind(rawMarker: string): string | null {
  const match = /^\[\[\s*([a-z]+)\s*:/i.exec(rawMarker);
  return match ? match[1].toLowerCase() : null;
}

/** Applies a [[canvas:…]] marker. Returns the board after it (null: closed) or undefined when it doesn't apply. */
function applyCanvasMarker(board: Board | null, marker: CanvasMarker): { board: Board | null } | undefined {
  switch (marker.action) {
    case "new":
      // Only the board background exists on the web (no screenshots, no live screen).
      if (marker.background.kind !== "board") return undefined;
      return { board: makeBoard(marker.title, marker.layout ?? "flowchart", marker.direction ?? "right") };
    case "open":
      // One board at a time on the web: there are no earlier canvases to reopen.
      return undefined;
    case "layout": {
      // Like a draw marker, a layout with no board open starts one, so nothing is lost.
      const target = board ?? makeDefaultBoard();
      target.layout = marker.layout;
      if (marker.direction) target.direction = marker.direction;
      return { board: target };
    }
    case "clear":
      if (!board) return undefined;
      // The board stays open with its title; everything drawn on it goes.
      board.nodes = [];
      board.edges = [];
      board.extras = [];
      return { board };
    case "close":
      if (!board) return undefined;
      return { board: null };
  }
}

/** Applies a [[draw:…]] marker to the board (ported from canvasStore.applyDrawMarker). False when it doesn't apply. */
function applyDrawMarker(board: Board, marker: DrawMarker): boolean {
  /** Written again: drawn now if it was held back (untouched otherwise, so a replay is no change). */
  const bringBack = (element: ElementState) => {
    if (element.hidden) element.hidden = false;
  };

  switch (marker.action) {
    case "node":
    case "column": {
      const existingNode = board.nodes.find((node) => node.name === marker.name);
      const label = marker.action === "node" ? marker.label : marker.title;
      if (existingNode) {
        // Written again: a relabel, and (after an interrupt) the moment it's finally drawn.
        existingNode.label = label;
        if (marker.action === "node") {
          if (marker.shape) existingNode.shape = marker.shape;
          if (marker.color) existingNode.color = marker.color;
          if (marker.parent) existingNode.parent = marker.parent;
        }
        bringBack(existingNode);
      } else {
        // A group already holds this name: it moves aside so the box keeps it (see "group").
        for (const extra of board.extras) {
          if (extra.kind === "group" && extra.name === marker.name) extra.name = `${marker.name}-group`;
        }
        board.nodes.push({
          name: marker.name,
          label,
          shape: marker.action === "node" ? marker.shape ?? "rectangle" : "rectangle",
          color: marker.action === "node" ? marker.color : null,
          parent: marker.action === "node" ? marker.parent : null,
          isColumn: marker.action === "column",
          addedOrder: board.nextNodeOrder++,
          pinnedCenter: null,
        });
      }
      return true;
    }
    case "arrow": {
      const pairEdges = board.edges.filter((edge) => edge.from === marker.from && edge.to === marker.to);
      const hasSameLabel = (edge: BoardEdge) => (edge.label ?? "").toLowerCase() === (marker.label ?? "").toLowerCase();
      // Written again (carrying on, or a relabel) is the same arrow. A sequence
      // carries several messages between the same two (SYN, then ACK): there
      // only an undrawn message with that label is the same one, and anything
      // else is a new message. Named outright (a>b~2): that one.
      const namedEdgeName = marker.occurrence ? `${marker.from}>${marker.to}~${marker.occurrence}` : null;
      let edge = namedEdgeName
        ? pairEdges.find((candidate) => edgeName(candidate) === namedEdgeName)
        : board.layout === "sequence"
          ? pairEdges.find((candidate) => candidate.hidden === true && hasSameLabel(candidate))
          : pairEdges.find(hasSameLabel) ?? pairEdges[0];
      if (edge) {
        if (marker.label) edge.label = marker.label;
        edge.style = marker.style;
        bringBack(edge);
      } else {
        const usedNames = new Set(board.edges.map(edgeName));
        let name = `${marker.from}>${marker.to}`;
        for (let occurrence = 2; usedNames.has(name); occurrence++) name = `${marker.from}>${marker.to}~${occurrence}`;
        if (namedEdgeName && !usedNames.has(namedEdgeName) && board.layout === "sequence") name = namedEdgeName;
        edge = { from: marker.from, to: marker.to, style: marker.style, label: marker.label, name };
        board.edges.push(edge);
      }
      return true;
    }
    case "note":
    case "highlight": {
      // The same highlight, or the same note written again, is the one
      // already there; a different note on the same element is a new one.
      const existingExtra = board.extras.find(
        (extra) =>
          extra.kind === marker.action &&
          "target" in extra &&
          extra.target === marker.target &&
          (marker.action === "highlight" || (extra.kind === "note" && extra.text.toLowerCase() === marker.text.toLowerCase())),
      );
      if (existingExtra) {
        bringBack(existingExtra);
        return true;
      }
      // Bridge-made names start with "_", which the tutor's never do.
      const name = `_${marker.action === "note" ? "n" : "h"}${board.nextExtraNumber++}`;
      board.extras.push(
        marker.action === "note" ? { kind: "note", name, target: marker.target, text: marker.text } : { kind: "highlight", name, target: marker.target },
      );
      return true;
    }
    case "group": {
      // A group and a box share Excalidraw ids by name ("curzor:same"), and the
      // live tutor sometimes names a group after a box already on the board
      // ([[draw:group same|Same state|cgst,sgst]] next to the node "same").
      // The box keeps the name; the group gets its own.
      const groupName = board.nodes.some((node) => node.name === marker.name) ? `${marker.name}-group` : marker.name;
      const existingGroup = board.extras.find((extra) => extra.kind === "group" && extra.name === groupName);
      if (existingGroup && existingGroup.kind === "group") {
        existingGroup.title = marker.title;
        existingGroup.members = marker.members;
        bringBack(existingGroup);
      } else {
        board.extras.push({ kind: "group", name: groupName, title: marker.title, members: marker.members });
      }
      return true;
    }
    case "item": {
      const existingItem = board.extras.find(
        (extra) => extra.kind === "item" && extra.column === marker.column && extra.text.toLowerCase() === marker.text.toLowerCase(),
      );
      if (existingItem) {
        bringBack(existingItem);
        return true;
      }
      board.extras.push({ kind: "item", name: `_i${board.nextExtraNumber++}`, column: marker.column, text: marker.text });
      return true;
    }
    case "edit": {
      const node = board.nodes.find((candidate) => candidate.name === marker.name);
      const extra = board.extras.find((candidate) => candidate.name === marker.name);
      const edge = board.edges.find((candidate) => edgeName(candidate) === marker.name);
      if (node) node.label = marker.label;
      else if (edge) edge.label = marker.label;
      else if (extra?.kind === "note") extra.text = marker.label;
      else if (extra?.kind === "item") extra.text = marker.label;
      else if (extra?.kind === "group") extra.title = marker.label;
      else if (extra?.kind === "mark") extra.label = marker.label;
      else return false;
      return true;
    }
    case "remove":
      return removeFromBoard(board, marker.name);
    case "mark":
      // Marks point into a screenshot or the live screen, which the web board doesn't have.
      return false;
  }
}

/**
 * Takes an element off the board: a node with its arrows, notes and
 * highlight (and out of any group), an arrow by name ("a>b"), or a note,
 * highlight, item or group. False when nothing had that name.
 */
function removeFromBoard(board: Board, name: string): boolean {
  const countBefore = board.nodes.length + board.edges.length + board.extras.length;
  const isNode = board.nodes.some((node) => node.name === name);
  board.nodes = board.nodes.filter((node) => node.name !== name);
  board.edges = board.edges.filter((edge) => edgeName(edge) !== name && (!isNode || (edge.from !== name && edge.to !== name)));
  board.extras = board.extras
    .filter((extra) => extra.name !== name && !(isNode && "target" in extra && extra.target === name) && !(isNode && extra.kind === "item" && extra.column === name))
    .map((extra) => (extra.kind === "group" && isNode ? { ...extra, members: extra.members.filter((member) => member !== name) } : extra))
    .filter((extra) => extra.kind !== "group" || extra.members.length > 0);
  return board.nodes.length + board.edges.length + board.extras.length !== countBefore;
}

/**
 * The board as the layout should see it: hidden nodes keep their place
 * (skeletonsFor leaves them out); other hidden elements, and notes or items
 * on a hidden node, wait (canvasStore.diagramFor without the user's erasing).
 */
function diagramFor(board: Board): CanvasDiagram {
  const hiddenNodeNames = new Set(board.nodes.filter((node) => node.hidden).map((node) => node.name));
  const extras: CanvasExtra[] = [];
  for (const extra of board.extras) {
    if (extra.hidden) continue;
    if ("target" in extra && hiddenNodeNames.has(extra.target)) continue;
    if (extra.kind === "item" && hiddenNodeNames.has(extra.column)) continue;
    if (extra.kind === "group") {
      // The frame goes around the members that are drawn.
      const members = extra.members.filter((member) => !hiddenNodeNames.has(member));
      if (members.length > 0) extras.push({ ...extra, members });
      continue;
    }
    extras.push(extra);
  }
  return {
    title: board.title,
    layout: board.layout,
    direction: board.direction,
    theme: "dark",
    markScale: 1,
    nodes: board.nodes,
    edges: board.edges.filter((edge) => !edge.hidden),
    extras,
    pinnedTopLefts: {},
  };
}

/** The board's skeletons, hidden nodes and what hangs on them left out (canvasStore.skeletonsFor). */
function skeletonsFor(board: Board): ElementSkeleton[] {
  const { skeletons } = layoutCanvas(diagramFor(board));
  const hiddenNodeNames = new Set(board.nodes.filter((node) => node.hidden).map((node) => node.name));
  const hiddenNodeIds = new Set([...hiddenNodeNames].map(claudeElementId));
  // Arrows to or from a node that isn't drawn yet wait with it (a sequence's messages aren't bound, so by name).
  const waitingEdgeIds = board.edges.filter((edge) => hiddenNodeNames.has(edge.from) || hiddenNodeNames.has(edge.to)).map((edge) => claudeElementId(edgeName(edge)));
  // A hidden node's own parts (its label, lifeline, timeline tick) wait with it.
  const belongsTo = (elementId: string, ownerIds: Iterable<string>) => {
    for (const ownerId of ownerIds) if (elementId === ownerId || elementId.startsWith(`${ownerId}/`)) return true;
    return false;
  };
  const drawn = skeletons.filter((skeleton) => {
    if (belongsTo(skeleton.id, hiddenNodeIds) || belongsTo(skeleton.id, waitingEdgeIds)) return false;
    const startId = (skeleton.start as { id?: string } | undefined)?.id;
    const endId = (skeleton.end as { id?: string } | undefined)?.id;
    return !(startId && hiddenNodeIds.has(startId)) && !(endId && hiddenNodeIds.has(endId));
  });
  // The title (and a timeline's axis) come with the drawing, never on their own…
  const isFurniture = (skeleton: ElementSkeleton) => skeleton.id === titleElementId || skeleton.id === claudeElementId("_timeline/axis");
  if (!drawn.every(isFurniture)) return drawn;
  // …except on a board that was just opened (or cleared): there the title is
  // written at once, where the layout will put it above the first box, so the
  // board visibly opens as the voice starts and nothing jumps when boxes come.
  if (!board.title) return [];
  return [{ id: titleElementId, type: "text", x: 0, y: titleFontSize * 0.3, text: board.title, fontSize: titleFontSize, fontFamily: excalifontFamily, strokeColor: titleStrokeColor }];
}

export function createBoardController(): BoardController {
  let board: Board | null = null;
  let revision = 0;
  let cachedSkeletons: { revision: number; skeletons: ElementSkeleton[] } | null = null;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        // A broken view must not stop the voice that applied the marker.
        console.error("[board] listener failed", error);
      }
    }
  };

  /** Runs a change; bumps the revision and tells listeners only when the board really changed. */
  const change = (applyChange: () => boolean): boolean => {
    const before = JSON.stringify(board);
    const applied = applyChange();
    if (applied && JSON.stringify(board) !== before) {
      revision += 1;
      notify();
    }
    return applied;
  };

  return {
    apply(rawMarker: string): boolean {
      const raw = rawMarker.trim();
      const kind = markerKind(raw);
      if (kind === "canvas") {
        const marker = parseCanvasMarker(raw);
        if (!marker) return false;
        return change(() => {
          const result = applyCanvasMarker(board, marker);
          if (!result) return false;
          board = result.board;
          return true;
        });
      }
      if (kind === "draw") {
        const marker = parseDrawMarker(raw);
        if (!marker) return false;
        return change(() => {
          const target = board ?? makeDefaultBoard();
          if (!applyDrawMarker(target, marker)) return false;
          board = target;
          return true;
        });
      }
      return false;
    },

    clear(): void {
      change(() => {
        board = null;
        return true;
      });
    },

    summary(): BoardSummary {
      if (!board) return { open: false, title: null, nodeNames: [] };
      return { open: true, title: board.title || null, nodeNames: board.nodes.filter((node) => !node.hidden).map((node) => node.name) };
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    skeletons(): Record<string, unknown>[] {
      if (!cachedSkeletons || cachedSkeletons.revision !== revision) {
        cachedSkeletons = { revision, skeletons: board ? skeletonsFor(board) : [] };
      }
      // Copies, so a caller (Excalidraw's converter) can never change the cached layout.
      return cachedSkeletons.skeletons.map((skeleton) => structuredClone(skeleton));
    },

    get revision(): number {
      return revision;
    },
  };
}
