// Turns a canvas's building blocks (Claude's named nodes, arrows, notes…)
// into positioned Excalidraw element skeletons, so diagrams come out clean
// every time: Claude names things, this file places them.
//
// The output is Excalidraw's "element skeleton" format; the canvas web app
// turns skeletons into full elements with Excalidraw's own
// convertToExcalidrawElements, which measures text and binds arrows.
//
// Layout runs again after every marker, on everything known so far. It is
// deterministic, keeps elements the user placed (or moved) where they are,
// and never overlaps two boxes (unit-tested in test/canvasLayout.test.ts).
// Every Claude element ID starts with "curzor:", which is how the web app
// tells Claude's elements from the user's.

import type { CanvasColorName, CanvasDirection, CanvasEdgeStyle, CanvasLayoutKind, CanvasNodeShape } from "../markers/canvasMarkers.js";

// MARK: - The model

export type CanvasNode = {
  name: string;
  label: string;
  shape: CanvasNodeShape;
  color: CanvasColorName | null;
  /** Tree layout: the node it hangs under. */
  parent: string | null;
  /** Compare layout: a column header (items hang under it). */
  isColumn: boolean;
  addedOrder: number;
  /** Where the user put it (they dragged it), in canvas coordinates; layout leaves it there. */
  pinnedCenter: { x: number; y: number } | null;
  /** The message count when the user dragged it: only nodes Claude adds after that line up next to it. */
  pinnedGeneration?: number;
  /** Colors the user gave it on the canvas (kept when Claude's drawing is rebuilt). */
  styleOverride?: { strokeColor: string; backgroundColor: string } | null;
  /** The size the user gave it (they resized it on the canvas). */
  sizeOverride?: { width: number; height: number } | null;
  /** Which of the user's messages it was drawn after (canvasStore counts them): older nodes stay put when a new part joins the user's shape. */
  generation?: number;
};

export type CanvasEdge = {
  from: string;
  to: string;
  style: CanvasEdgeStyle;
  label: string | null;
  /**
   * Its identity (element ID "curzor:<name>"): "a>b", or "a>b~2" for the
   * second message between the same two in a sequence diagram. Defaults to "a>b".
   */
  name?: string;
  /** The color the user gave it on the canvas. */
  styleOverride?: { strokeColor: string } | null;
  /** Which of the user's messages it was drawn after (see CanvasNode.generation). */
  generation?: number;
};

/** An arrow's name: its element ID without the prefix. */
export function edgeName(edge: CanvasEdge): string {
  return edge.name ?? `${edge.from}>${edge.to}`;
}

export type CanvasExtra =
  | { kind: "note"; name: string; target: string; text: string; styleOverride?: { strokeColor: string; backgroundColor: string } | null }
  | { kind: "highlight"; name: string; target: string }
  | { kind: "group"; name: string; title: string; members: string[] }
  | { kind: "item"; name: string; column: string; text: string }
  /** An annotation at fixed canvas coordinates (over a screenshot or the live screen). */
  | {
      kind: "mark";
      name: string;
      shape: "circle" | "box" | "arrow-to" | "label" | "line";
      /** circle/box/line: x1,y1,x2,y2; arrow-to/label: x,y. Canvas coordinates. */
      values: number[];
      label: string | null;
      /** The image or display it's on, in canvas coordinates: its label stays inside. */
      bounds?: Rect | null;
    };

/**
 * One of the user's own shapes, which Claude's arrows can connect to (u1, u2…).
 * An annotation (a freehand stroke, or a shape drawn over Claude's
 * elements, like a circle around a box to ask about it) marks up the
 * drawing: Claude's elements don't slide out of its way.
 */
export type UserShape = { name: string; x: number; y: number; width: number; height: number; label: string | null; isAnnotation?: boolean };

export type CanvasDiagram = {
  title: string;
  layout: CanvasLayoutKind;
  direction: CanvasDirection;
  /** Board canvases are drawn in Excalidraw's dark theme; screenshot and live ones in light. */
  theme: "dark" | "light";
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  extras: CanvasExtra[];
  /**
   * How big annotations are drawn (marks over a screenshot or the screen).
   * 1 for the live screen (points); a 2000-pixel screenshot shown fitted in
   * a pane needs its labels and strokes larger, in proportion.
   */
  markScale?: number;
  /** Notes, items, marks, highlights and titles the user dragged: their top-left, by element ID. */
  pinnedTopLefts?: Record<string, { x: number; y: number }>;
};

/** An Excalidraw element skeleton (see Excalidraw's data/transform.ts). Kept loose on purpose. */
export type ElementSkeleton = Record<string, unknown> & { id: string; type: string; x: number; y: number };

export type Rect = { x: number; y: number; width: number; height: number };

export const claudeElementIdPrefix = "curzor:";
export function claudeElementId(name: string): string {
  return `${claudeElementIdPrefix}${name}`;
}

// MARK: - Look

const fontFamilyExcalifont = 5;
const nodeFontSize = 20;
const smallFontSize = 16;
const titleFontSize = 28;
/**
 * Excalifont's average character width as a fraction of the font size.
 * Measured in the canvas app (canvas-web/scripts/checkCanvasRendering.mjs):
 * real labels are about 0.48; a little over that keeps spacing safe.
 */
const averageCharacterWidthRatio = 0.52;
const lineHeightRatio = 1.25;

const nodeMinimumWidth = 150;
const nodeMaximumTextWidth = 220;
const nodePaddingX = 22;
const nodePaddingY = 16;
const rankGap = 110;
const siblingGap = 50;
const noteMaximumTextWidth = 200;

/** Fill colors per name. Stored as Excalidraw's light palette; the dark board theme inverts them into deep tones. */
const fillColors: Record<CanvasColorName, string> = {
  blue: "#a5d8ff",
  green: "#b2f2bb",
  orange: "#ffd8a8",
  red: "#ffc9c9",
  purple: "#d0bfff",
  gray: "#e9ecef",
};
const defaultNodeFill = "#e7f5ff";
const strokeColor = "#1e1e1e";
const annotationColor = "#e03131";

// MARK: - Text measuring (an estimate; the web app measures exactly)

export function estimateTextSize(text: string, fontSize: number, maximumWidth: number): { width: number; height: number; lineCount: number } {
  const characterWidth = fontSize * averageCharacterWidthRatio;
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let currentLine = "";
  for (const word of words) {
    const candidateLine = currentLine ? `${currentLine} ${word}` : word;
    if (candidateLine.length * characterWidth > maximumWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = candidateLine;
    }
  }
  if (currentLine) lines.push(currentLine);
  const lineCount = Math.max(1, lines.length);
  const widestLineLength = Math.max(0, ...lines.map((line) => line.length));
  return {
    width: Math.min(maximumWidth, Math.max(characterWidth, widestLineLength * characterWidth)),
    height: lineCount * fontSize * lineHeightRatio,
    lineCount,
  };
}

function nodeSize(node: CanvasNode): { width: number; height: number } {
  if (node.sizeOverride && node.sizeOverride.width > 0 && node.sizeOverride.height > 0) return { ...node.sizeOverride };
  const textSize = estimateTextSize(node.label, nodeFontSize, nodeMaximumTextWidth);
  let width = Math.max(nodeMinimumWidth, Math.ceil(textSize.width + 2 * nodePaddingX));
  let height = Math.ceil(textSize.height + 2 * nodePaddingY);
  // Ellipses and diamonds hold less text in the same box.
  if (node.shape === "ellipse") {
    width = Math.ceil(width * 1.25);
    height = Math.ceil(height * 1.3);
  } else if (node.shape === "diamond") {
    width = Math.ceil(width * 1.45);
    height = Math.ceil(height * 1.6);
  }
  return { width, height };
}

// MARK: - Placing nodes

type PlacedNode = { node: CanvasNode; rect: Rect };

/**
 * Arrows that close a loop (b>a after a>b, or the last step back to the
 * first): they're ignored for ranking, so the order doesn't flip back and
 * forth, and drawn as arcs around the diagram instead of through it.
 * Taken in the order Claude wrote them: the first arrow of a loop is the forward one.
 */
export function findBackEdgeNames(nodes: CanvasNode[], edges: CanvasEdge[]): Set<string> {
  const nodeNames = new Set(nodes.map((node) => node.name));
  const forwardTargets = new Map<string, Set<string>>();
  const backEdgeNames = new Set<string>();
  const canReach = (start: string, goal: string): boolean => {
    const seen = new Set<string>();
    const pending = [start];
    while (pending.length > 0) {
      const current = pending.pop()!;
      if (current === goal) return true;
      if (seen.has(current)) continue;
      seen.add(current);
      pending.push(...(forwardTargets.get(current) ?? []));
    }
    return false;
  };
  for (const edge of edges) {
    if (edge.style === "line" || !nodeNames.has(edge.from) || !nodeNames.has(edge.to) || edge.from === edge.to) continue;
    if (canReach(edge.to, edge.from)) {
      backEdgeNames.add(edgeName(edge));
      continue;
    }
    if (!forwardTargets.has(edge.from)) forwardTargets.set(edge.from, new Set());
    forwardTargets.get(edge.from)!.add(edge.to);
  }
  return backEdgeNames;
}

/** Ranks for a layered layout: an arrow's target sits at least one rank after its source. */
function computeRanks(nodes: CanvasNode[], edges: CanvasEdge[]): Map<string, number> {
  const ranks = new Map<string, number>();
  const nodeNames = new Set(nodes.map((node) => node.name));
  const backEdgeNames = findBackEdgeNames(nodes, edges);
  const directedEdges = edges.filter(
    (edge) => edge.style !== "line" && nodeNames.has(edge.from) && nodeNames.has(edge.to) && edge.from !== edge.to && !backEdgeNames.has(edgeName(edge)),
  );
  const hasAnyEdge = new Set(directedEdges.flatMap((edge) => [edge.from, edge.to]));
  const orderedNodes = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);

  // A node with no arrows yet follows the node added before it: explanations
  // usually go in order, and its arrow usually arrives a sentence later.
  let previousRank = -1;
  for (const node of orderedNodes) {
    const initialRank = hasAnyEdge.has(node.name) ? 0 : previousRank + 1;
    ranks.set(node.name, Math.max(0, initialRank));
    previousRank = ranks.get(node.name)!;
  }
  // Longest path over the forward arrows (a DAG now, so this settles).
  for (let pass = 0; pass <= nodes.length; pass++) {
    let changed = false;
    for (const edge of directedEdges) {
      const requiredRank = ranks.get(edge.from)! + 1;
      if (requiredRank > ranks.get(edge.to)!) {
        ranks.set(edge.to, requiredRank);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return ranks;
}

function layoutLayered(nodes: CanvasNode[], edges: CanvasEdge[], direction: CanvasDirection, groupIndexByNodeName: Map<string, number> = new Map()): PlacedNode[] {
  const ranks = computeRanks(nodes, edges);
  const nodesByRank = new Map<number, CanvasNode[]>();
  for (const node of [...nodes].sort((first, second) => first.addedOrder - second.addedOrder)) {
    const rank = ranks.get(node.name)!;
    nodesByRank.set(rank, [...(nodesByRank.get(rank) ?? []), node]);
  }
  const sortedRanks = [...nodesByRank.keys()].sort((first, second) => first - second);

  // Fewer crossings: order each rank by the average position of its sources.
  const orderInRank = new Map<string, number>();
  for (const rank of sortedRanks) {
    const rankNodes = nodesByRank.get(rank)!;
    const barycenter = (node: CanvasNode) => {
      const sourcePositions = edges.filter((edge) => edge.to === node.name && orderInRank.has(edge.from)).map((edge) => orderInRank.get(edge.from)!);
      return sourcePositions.length > 0 ? sourcePositions.reduce((sum, value) => sum + value, 0) / sourcePositions.length : Number.POSITIVE_INFINITY;
    };
    rankNodes.sort((first, second) => {
      const difference = barycenter(first) - barycenter(second);
      return Number.isFinite(difference) && difference !== 0 ? difference : first.addedOrder - second.addedOrder;
    });
    // A group's members sit next to each other, so its frame holds only them.
    rankNodes.splice(0, rankNodes.length, ...keepGroupsTogether(rankNodes, (node) => node.name, groupIndexByNodeName));
    rankNodes.forEach((node, index) => orderInRank.set(node.name, index));
  }

  const sizes = new Map(nodes.map((node) => [node.name, nodeSize(node)]));
  const placedNodes: PlacedNode[] = [];
  // A group's frame reaches past its members (44 above, 22 below and to the
  // sides): where a group starts or ends, neighbours keep clear of it.
  const groupBoundaryGap = direction === "right" ? 84 : 64;
  // Main axis: one band per rank, as deep as its biggest node.
  let mainAxisPosition = 0;
  for (const rank of sortedRanks) {
    const rankNodes = nodesByRank.get(rank)!;
    const bandDepth = Math.max(...rankNodes.map((node) => (direction === "right" ? sizes.get(node.name)!.width : sizes.get(node.name)!.height)));
    const crossLengths = rankNodes.map((node) => (direction === "right" ? sizes.get(node.name)!.height : sizes.get(node.name)!.width));
    const gapsAfter = rankNodes.map((node, index): number => {
      const nextNode = rankNodes[index + 1];
      if (!nextNode) return 0;
      return isGroupBoundary(groupIndexByNodeName, node.name, nextNode.name) ? groupBoundaryGap : siblingGap;
    });
    const totalCrossLength = crossLengths.reduce((sum, length) => sum + length, 0) + gapsAfter.reduce((sum, gap) => sum + gap, 0);
    let crossPosition = -totalCrossLength / 2;
    rankNodes.forEach((node, index) => {
      const size = sizes.get(node.name)!;
      const crossLength = crossLengths[index];
      const mainOffset = ((direction === "right" ? bandDepth - size.width : bandDepth - size.height) / 2);
      const rect =
        direction === "right"
          ? { x: mainAxisPosition + mainOffset, y: crossPosition, width: size.width, height: size.height }
          : { x: crossPosition, y: mainAxisPosition + mainOffset, width: size.width, height: size.height };
      placedNodes.push({ node, rect });
      crossPosition += crossLength + gapsAfter[index];
    });
    mainAxisPosition += bandDepth + rankGap;
  }
  return placedNodes;
}

/** Two neighbours where a group frame starts or ends between them. */
function isGroupBoundary(groupIndexByNodeName: Map<string, number>, firstName: string, secondName: string): boolean {
  const firstGroup = groupIndexByNodeName.get(firstName);
  const secondGroup = groupIndexByNodeName.get(secondName);
  return firstGroup !== secondGroup && (firstGroup !== undefined || secondGroup !== undefined);
}

/** The same nodes, each group's members moved up next to its first member (order otherwise kept). */
function keepGroupsTogether<Item>(itemsInOrder: Item[], nameOf: (item: Item) => string, groupIndexByNodeName: Map<string, number>): Item[] {
  const ordered: Item[] = [];
  const emittedGroups = new Set<number>();
  for (const item of itemsInOrder) {
    const groupIndex = groupIndexByNodeName.get(nameOf(item));
    if (groupIndex === undefined) {
      ordered.push(item);
    } else if (!emittedGroups.has(groupIndex)) {
      emittedGroups.add(groupIndex);
      ordered.push(...itemsInOrder.filter((candidate) => groupIndexByNodeName.get(nameOf(candidate)) === groupIndex));
    }
  }
  return ordered;
}

function layoutTree(nodes: CanvasNode[], edges: CanvasEdge[], groupIndexByNodeName: Map<string, number> = new Map()): PlacedNode[] {
  // Parent: `under=`, or else the source of the first arrow into the node.
  const nodeNames = new Set(nodes.map((node) => node.name));
  const parentOf = new Map<string, string>();
  for (const node of nodes) {
    const arrowParent = edges.find((edge) => edge.to === node.name && nodeNames.has(edge.from) && edge.from !== node.name)?.from;
    const parent = node.parent && nodeNames.has(node.parent) ? node.parent : arrowParent;
    if (parent) parentOf.set(node.name, parent);
  }
  // Break any loop the arrows might make: walking up must end at a root.
  for (const node of nodes) {
    const seen = new Set<string>([node.name]);
    let current = parentOf.get(node.name);
    while (current) {
      if (seen.has(current)) {
        parentOf.delete(node.name);
        break;
      }
      seen.add(current);
      current = parentOf.get(current);
    }
  }
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const childrenOf = new Map<string, CanvasNode[]>();
  for (const node of ordered) {
    const parent = parentOf.get(node.name);
    if (parent) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), node]);
  }
  // A group's members sit side by side under their parent, so its frame holds only them.
  for (const [parent, children] of childrenOf) childrenOf.set(parent, keepGroupsTogether(children, (node) => node.name, groupIndexByNodeName));
  const roots = keepGroupsTogether(ordered.filter((node) => !parentOf.has(node.name)), (node) => node.name, groupIndexByNodeName);
  const sizes = new Map(nodes.map((node) => [node.name, nodeSize(node)]));
  const gapBetween = (first: CanvasNode, second: CanvasNode) => (isGroupBoundary(groupIndexByNodeName, first.name, second.name) ? 64 : siblingGap);
  const totalGaps = (siblings: CanvasNode[]) => siblings.slice(1).reduce((sum, sibling, index) => sum + gapBetween(siblings[index], sibling), 0);

  // Each subtree is as wide as its children side by side (or itself).
  const subtreeWidths = new Map<string, number>();
  const measure = (node: CanvasNode): number => {
    const children = childrenOf.get(node.name) ?? [];
    const childrenWidth = children.reduce((sum, child) => sum + measure(child), 0) + totalGaps(children);
    const width = Math.max(sizes.get(node.name)!.width, childrenWidth);
    subtreeWidths.set(node.name, width);
    return width;
  };
  roots.forEach(measure);

  const levelHeight = Math.max(...nodes.map((node) => sizes.get(node.name)!.height)) + 90;
  const placedNodes: PlacedNode[] = [];
  const place = (node: CanvasNode, left: number, depth: number) => {
    const size = sizes.get(node.name)!;
    const subtreeWidth = subtreeWidths.get(node.name)!;
    placedNodes.push({ node, rect: { x: left + (subtreeWidth - size.width) / 2, y: depth * levelHeight, width: size.width, height: size.height } });
    const children = childrenOf.get(node.name) ?? [];
    const childrenWidth = children.reduce((sum, child) => sum + subtreeWidths.get(child.name)!, 0) + totalGaps(children);
    let childLeft = left + (subtreeWidth - childrenWidth) / 2;
    children.forEach((child, index) => {
      place(child, childLeft, depth + 1);
      const nextChild = children[index + 1];
      childLeft += subtreeWidths.get(child.name)! + (nextChild ? gapBetween(child, nextChild) : 0);
    });
  };
  let rootLeft = 0;
  roots.forEach((root, index) => {
    place(root, rootLeft, 0);
    const nextRoot = roots[index + 1];
    rootLeft += subtreeWidths.get(root.name)! + (nextRoot ? Math.max(siblingGap * 2, gapBetween(root, nextRoot)) : 0);
  });
  return placedNodes;
}

function layoutCycle(nodes: CanvasNode[]): PlacedNode[] {
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const sizes = ordered.map(nodeSize);
  if (ordered.length === 1) return [{ node: ordered[0], rect: { x: 0, y: 0, ...sizes[0] } }];
  const largestDiagonal = Math.max(...sizes.map((size) => Math.hypot(size.width, size.height)));
  // Neighbours on the circle are at least one diagonal plus a gap apart.
  const radius = Math.max(180, ((largestDiagonal + siblingGap) * ordered.length) / (2 * Math.PI));
  return ordered.map((node, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / ordered.length;
    const centerX = radius * Math.cos(angle);
    const centerY = radius * Math.sin(angle);
    return { node, rect: { x: centerX - sizes[index].width / 2, y: centerY - sizes[index].height / 2, ...sizes[index] } };
  });
}

function layoutStack(nodes: CanvasNode[], groupIndexByNodeName: Map<string, number> = new Map()): PlacedNode[] {
  // A stack's order is its content (application above transport): never reordered.
  // A group whose layers aren't next to each other gets an outline per layer (step 7).
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const sizes = ordered.map(nodeSize);
  const layerWidth = Math.max(360, ...sizes.map((size) => size.width));
  const indexesByGroup = new Map<number, number[]>();
  ordered.forEach((node, index) => {
    const groupIndex = groupIndexByNodeName.get(node.name);
    if (groupIndex !== undefined) indexesByGroup.set(groupIndex, [...(indexesByGroup.get(groupIndex) ?? []), index]);
  });
  const isContiguousGroup = (groupIndex: number | undefined) => {
    const indexes = groupIndex === undefined ? [] : indexesByGroup.get(groupIndex) ?? [];
    return indexes.length > 0 && indexes[indexes.length - 1] - indexes[0] === indexes.length - 1;
  };
  let top = 0;
  return ordered.map((node, index) => {
    const rect = { x: 0, y: top, width: layerWidth, height: sizes[index].height };
    const nextNode = ordered[index + 1];
    // Layers sit close; a group's frame (around layers next to each other) needs room above and below it.
    const startsOrEndsFrame =
      nextNode !== undefined &&
      isGroupBoundary(groupIndexByNodeName, node.name, nextNode.name) &&
      (isContiguousGroup(groupIndexByNodeName.get(node.name)) || isContiguousGroup(groupIndexByNodeName.get(nextNode.name)));
    top += sizes[index].height + (startsOrEndsFrame ? 80 : 14);
    return { node, rect };
  });
}

function layoutTimeline(nodes: CanvasNode[]): PlacedNode[] {
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const sizes = ordered.map(nodeSize);
  const step = Math.max(...sizes.map((size) => size.width)) + 40;
  // Events alternate above and below the axis (y = 0), so long labels have room.
  return ordered.map((node, index) => {
    const size = sizes[index];
    const centerX = index * step;
    const isAbove = index % 2 === 0;
    return { node, rect: { x: centerX - size.width / 2, y: isAbove ? -60 - size.height : 60, width: size.width, height: size.height } };
  });
}

function layoutSequence(nodes: CanvasNode[]): PlacedNode[] {
  const ordered = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const sizes = ordered.map(nodeSize);
  const columnWidth = Math.max(...sizes.map((size) => size.width)) + 80;
  return ordered.map((node, index) => ({
    node,
    rect: { x: index * columnWidth + (columnWidth - sizes[index].width) / 2, y: 0, width: sizes[index].width, height: sizes[index].height },
  }));
}

function layoutCompare(nodes: CanvasNode[], items: Extract<CanvasExtra, { kind: "item" }>[]): { placedNodes: PlacedNode[]; itemRects: Map<string, Rect> } {
  const columns = [...nodes].sort((first, second) => first.addedOrder - second.addedOrder);
  const itemsByColumn = new Map(columns.map((column) => [column.name, items.filter((item) => item.column === column.name)]));
  const allTexts = [...columns.map((column) => column.label), ...items.map((item) => item.text)];
  const columnWidth = Math.max(200, ...allTexts.map((text) => estimateTextSize(text, smallFontSize, 240).width + 2 * nodePaddingX));
  const headerHeight = Math.max(...columns.map((column) => estimateTextSize(column.label, nodeFontSize, columnWidth - 2 * nodePaddingX).height)) + 2 * nodePaddingY;
  const rowCount = Math.max(0, ...columns.map((column) => itemsByColumn.get(column.name)!.length));
  // Rows line up across columns: each as tall as its tallest item.
  const rowHeights = Array.from({ length: rowCount }, (_, rowIndex) =>
    Math.max(
      40,
      ...columns.map((column) => {
        const item = itemsByColumn.get(column.name)![rowIndex];
        return item ? estimateTextSize(item.text, smallFontSize, columnWidth - 2 * nodePaddingX).height + 2 * 12 : 0;
      }),
    ),
  );
  const placedNodes: PlacedNode[] = [];
  const itemRects = new Map<string, Rect>();
  columns.forEach((column, columnIndex) => {
    const left = columnIndex * (columnWidth + 24);
    placedNodes.push({ node: column, rect: { x: left, y: 0, width: columnWidth, height: headerHeight } });
    let top = headerHeight + 12;
    itemsByColumn.get(column.name)!.forEach((item, rowIndex) => {
      itemRects.set(item.name, { x: left, y: top, width: columnWidth, height: rowHeights[rowIndex] });
      top += rowHeights[rowIndex] + 8;
    });
  });
  return { placedNodes, itemRects };
}

// MARK: - Geometry helpers

export function rectsOverlap(first: Rect, second: Rect, margin = 0): boolean {
  return (
    first.x < second.x + second.width + margin &&
    second.x < first.x + first.width + margin &&
    first.y < second.y + second.height + margin &&
    second.y < first.y + first.height + margin
  );
}

function boundsOf(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const minX = Math.min(...rects.map((rect) => rect.x));
  const minY = Math.min(...rects.map((rect) => rect.y));
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function center(rect: Rect): { x: number; y: number } {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** Where the line from the rect's center towards `toward` leaves the rect (or ellipse). */
function borderPoint(rect: Rect, shape: CanvasNodeShape, toward: { x: number; y: number }): { x: number; y: number } {
  const rectCenter = center(rect);
  const deltaX = toward.x - rectCenter.x;
  const deltaY = toward.y - rectCenter.y;
  if (deltaX === 0 && deltaY === 0) return rectCenter;
  const halfWidth = rect.width / 2;
  const halfHeight = rect.height / 2;
  let scale: number;
  if (shape === "ellipse") {
    scale = 1 / Math.sqrt((deltaX * deltaX) / (halfWidth * halfWidth) + (deltaY * deltaY) / (halfHeight * halfHeight));
  } else if (shape === "diamond") {
    scale = 1 / (Math.abs(deltaX) / halfWidth + Math.abs(deltaY) / halfHeight);
  } else {
    scale = Math.min(halfWidth / Math.abs(deltaX || 1e-9), halfHeight / Math.abs(deltaY || 1e-9));
  }
  return { x: rectCenter.x + deltaX * scale, y: rectCenter.y + deltaY * scale };
}

// MARK: - The diagram

export type LaidOutCanvas = {
  skeletons: ElementSkeleton[];
  /** Box of every node, note and item, by element name (for tests and descriptions). */
  boxesByName: Map<string, Rect>;
};

/** Reserved element IDs (Claude's names can't start with "_", so these never collide). */
export const titleElementId = `${claudeElementIdPrefix}_title`;

/**
 * Lays out the whole diagram. `userShapes` are the user's own shapes: Claude's
 * arrows may connect to them, and Claude's nodes keep clear of them.
 */
export function layoutCanvas(diagram: CanvasDiagram, userShapes: UserShape[] = []): LaidOutCanvas {
  const skeletons: ElementSkeleton[] = [];
  const boxesByName = new Map<string, Rect>();
  const isAnnotationCanvas = diagram.layout === "free";
  const pinnedTopLefts = diagram.pinnedTopLefts ?? {};
  const items = diagram.extras.filter((extra): extra is Extract<CanvasExtra, { kind: "item" }> => extra.kind === "item");
  const groups = diagram.extras.filter((extra): extra is Extract<CanvasExtra, { kind: "group" }> => extra.kind === "group");
  const groupIndexByNodeName = new Map<string, number>();
  groups.forEach((group, groupIndex) => group.members.forEach((member) => groupIndexByNodeName.has(member) || groupIndexByNodeName.set(member, groupIndex)));
  const userShapeRects = new Map(userShapes.map((shape) => [shape.name, { x: shape.x, y: shape.y, width: shape.width, height: shape.height }]));

  // 1. Place the nodes with the canvas's layout. A new part joined to one of
  //    the user's shapes while Claude's earlier drawing stays (see
  //    findDetachedNewParts) is laid out on its own, to go next to that shape.
  const detachedParts = findDetachedNewParts(diagram, new Set(userShapeRects.keys()));
  const detachedNames = new Set(detachedParts.flatMap((part) => [...part]));
  const mainNodes = diagram.nodes.filter((node) => !detachedNames.has(node.name));
  let placedNodes: PlacedNode[];
  let itemRects = new Map<string, Rect>();
  switch (diagram.layout) {
    case "tree":
      placedNodes = layoutTree(mainNodes, diagram.edges, groupIndexByNodeName);
      break;
    case "cycle":
      placedNodes = layoutCycle(mainNodes);
      break;
    case "stack":
      placedNodes = layoutStack(mainNodes, groupIndexByNodeName);
      break;
    case "timeline":
      placedNodes = layoutTimeline(mainNodes);
      break;
    case "sequence":
      placedNodes = layoutSequence(mainNodes);
      break;
    case "compare":
      ({ placedNodes, itemRects } = layoutCompare(mainNodes, items));
      break;
    case "free":
    case "flowchart":
      placedNodes = layoutLayered(mainNodes, diagram.edges, diagram.direction, groupIndexByNodeName);
      break;
  }
  const detachedPlacedParts = detachedParts.map((part) =>
    layoutLayered(diagram.nodes.filter((node) => part.has(node.name)), diagram.edges, diagram.direction, groupIndexByNodeName),
  );
  placedNodes = [...placedNodes, ...detachedPlacedParts.flat()];

  // 2. Nodes the user dragged stay where they put them (a comparison
  //    column's items go with its header).
  const pinnedNodes = placedNodes.filter((placed) => placed.node.pinnedCenter);
  const pinnedItemRects: Rect[] = [];
  // Where the layout would have put them: the rest stays where it was when one is dragged away.
  const pinnedLayoutRects = pinnedNodes.map((placed) => placed.rect);
  for (const placed of pinnedNodes) {
    const pinnedCenter = placed.node.pinnedCenter!;
    const pinnedRect = { ...placed.rect, x: pinnedCenter.x - placed.rect.width / 2, y: pinnedCenter.y - placed.rect.height / 2 };
    for (const item of items) {
      const itemRect = item.column === placed.node.name ? itemRects.get(item.name) : undefined;
      if (!itemRect) continue;
      const movedItemRect = { ...itemRect, x: itemRect.x + pinnedRect.x - placed.rect.x, y: itemRect.y + pinnedRect.y - placed.rect.y };
      itemRects.set(item.name, movedItemRect);
      pinnedItemRects.push(movedItemRect);
    }
    placed.rect = pinnedRect;
  }

  // 3. The rest moves in connected pieces. A piece joined to one of the
  //    user's shapes (or a pinned node) goes next to it: "add the retry path
  //    here" extends their drawing. Every other piece keeps the default spot
  //    under the title. Each piece slides along until it's clear of the
  //    user's shapes (not their annotations) and of the pieces placed before it.
  //    Layouts with a shape of their own (a stack, a comparison, a timeline,
  //    a sequence, a cycle) move as one piece, so they're never torn apart.
  const freeNodes = placedNodes.filter((placed) => !placed.node.pinnedCenter);
  const anchorRects = new Map<string, Rect>([...pinnedNodes.map((placed): [string, Rect] => [placed.node.name, placed.rect]), ...userShapeRects]);
  const keepsItsShape = ["stack", "compare", "timeline", "sequence", "cycle"].includes(diagram.layout);
  const pieces = [
    ...splitIntoConnectedPieces(freeNodes.filter((placed) => !detachedNames.has(placed.node.name)), diagram.edges, itemRects, items, keepsItsShape),
    ...detachedParts.flatMap((part) => splitIntoConnectedPieces(freeNodes.filter((placed) => part.has(placed.node.name)), diagram.edges, itemRects, items, true)),
  ];
  const anchoredPieces: Array<{ piece: DiagramPiece; candidateOffsets: Array<{ offsetX: number; offsetY: number }> }> = [];
  const defaultPieces: DiagramPiece[] = [];
  for (const piece of pieces) {
    const candidateOffsets = findAnchorOffsets(diagram, piece.nodes, anchorRects, pinnedNodes);
    if (candidateOffsets.length > 0) anchoredPieces.push({ piece, candidateOffsets });
    else defaultPieces.push(piece);
  }
  const titleSpace = isAnnotationCanvas ? 0 : titleFontSize * 2.2;
  const defaultBounds = boundsOf([...defaultPieces.flatMap((piece) => piece.rects), ...(defaultPieces.length > 0 ? pinnedLayoutRects : [])]);
  const placedRects: Rect[] = [
    ...pinnedNodes.map((placed) => placed.rect),
    ...pinnedItemRects,
    ...userShapes.filter((shape) => !shape.isAnnotation).map((shape) => userShapeRects.get(shape.name)!),
  ];
  const placePiece = (piece: DiagramPiece, initialOffsetX: number, initialOffsetY: number) => {
    let offsetX = initialOffsetX;
    let offsetY = initialOffsetY;
    const shifted = (rect: Rect) => ({ ...rect, x: rect.x + offsetX, y: rect.y + offsetY });
    for (let attempt = 0; attempt < 60; attempt++) {
      const collides = piece.rects.some((rect) => placedRects.some((obstacle) => rectsOverlap(shifted(rect), obstacle, 30)));
      if (!collides) break;
      if (diagram.direction === "down") offsetY += 60;
      else offsetX += 60;
    }
    for (const placed of piece.nodes) placed.rect = shifted(placed.rect);
    for (const itemName of piece.itemNames) itemRects.set(itemName, shifted(itemRects.get(itemName)!));
    placedRects.push(...piece.nodes.map((placed) => placed.rect), ...piece.itemNames.map((itemName) => itemRects.get(itemName)!));
  };
  // The main drawing first, then what joins the user's shapes: the first
  // spot around the shape that's clear (after it, below, above, before),
  // else sliding on from the first.
  for (const piece of defaultPieces) placePiece(piece, defaultBounds ? -defaultBounds.x : 0, defaultBounds ? -defaultBounds.y + titleSpace : 0);
  for (const { piece, candidateOffsets } of anchoredPieces) {
    const clearOffset = candidateOffsets.find(({ offsetX, offsetY }) =>
      piece.rects.every((rect) => placedRects.every((obstacle) => !rectsOverlap({ ...rect, x: rect.x + offsetX, y: rect.y + offsetY }, obstacle, 30))),
    );
    const offset = clearOffset ?? candidateOffsets[0];
    placePiece(piece, offset.offsetX, offset.offsetY);
  }
  // Items the user dragged stay where they put them.
  for (const [itemName, rect] of itemRects) {
    const pinned = pinnedTopLefts[claudeElementId(itemName)];
    if (pinned) itemRects.set(itemName, { ...rect, x: pinned.x, y: pinned.y });
  }

  // 4. Nodes and comparison items.
  const placedByName = new Map(placedNodes.map((placed) => [placed.node.name, placed]));
  for (const placed of placedNodes) {
    boxesByName.set(placed.node.name, placed.rect);
    skeletons.push(makeNodeSkeleton(placed, diagram));
  }
  for (const [itemName, rect] of itemRects) {
    const item = items.find((candidate) => candidate.name === itemName)!;
    boxesByName.set(itemName, rect);
    skeletons.push({
      id: claudeElementId(itemName),
      type: "rectangle",
      ...rect,
      strokeColor: "#ced4da",
      backgroundColor: "#f1f3f5",
      fillStyle: "solid",
      roughness: 0,
      roundness: { type: 3 },
      // The label's color is set: it would otherwise take the box's light outline.
      label: { id: claudeElementId(`${itemName}/label`), text: item.text, fontSize: smallFontSize, fontFamily: fontFamilyExcalifont, textAlign: "left", strokeColor },
      customData: { curzorOwnerIds: [claudeElementId(item.column)] },
    });
  }

  // 5. Sequence diagrams: lifelines, and messages going down in order. Timelines: the axis.
  if (diagram.layout === "sequence") {
    skeletons.push(...makeSequenceElements(diagram, placedByName));
  } else if (diagram.layout === "timeline") {
    skeletons.push(...makeTimelineAxis(placedNodes));
  }

  // 6. Arrows between nodes (and the user's shapes). In a tree, a node hung
  //    `under=` a parent gets its connecting line even without an arrow.
  const impliedTreeEdges: CanvasEdge[] =
    diagram.layout === "tree"
      ? diagram.nodes
          .filter((node) => node.parent && placedByName.has(node.parent) && !diagram.edges.some((edge) => (edge.from === node.parent && edge.to === node.name) || (edge.to === node.parent && edge.from === node.name)))
          .map((node) => ({ from: node.parent!, to: node.name, style: "line" as const, label: null, name: `${node.parent}>${node.name}` }))
      : [];
  if (diagram.layout !== "sequence") {
    const allEdges = [...diagram.edges, ...impliedTreeEdges];
    const backEdgeNames = diagram.layout === "flowchart" || diagram.layout === "free" ? findBackEdgeNames(diagram.nodes, diagram.edges) : new Set<string>();
    const edgeNames = new Set(allEdges.map(edgeName));
    const boxRects = [
      ...placedNodes.map((placed): [string, Rect] => [placed.node.name, placed.rect]),
      ...[...itemRects].map(([itemName, rect]): [string, Rect] => [itemName, rect]),
      ...userShapes.filter((shape) => !shape.isAnnotation).map((shape): [string, Rect] => [shape.name, userShapeRects.get(shape.name)!]),
    ];
    for (const edge of allEdges) {
      const fromRect = placedByName.get(edge.from)?.rect ?? userShapeRects.get(edge.from);
      const toRect = placedByName.get(edge.to)?.rect ?? userShapeRects.get(edge.to);
      if (!fromRect || !toRect) continue; // waits for its other end
      const fromShape = placedByName.get(edge.from)?.node.shape ?? "rectangle";
      const toShape = placedByName.get(edge.to)?.node.shape ?? "rectangle";
      // How far the arrow bows off the straight line: a loop back arcs around
      // the diagram (clear of the boxes in between); a pair going both ways
      // (request, response) bows apart.
      let bow = 0;
      if (diagram.layout === "cycle") bow = 0.18;
      else if (backEdgeNames.has(edgeName(edge))) bow = 0.38;
      else if (edgeNames.has(`${edge.to}>${edge.from}`)) bow = 0.12;
      const isSelfLoop = edge.from === edge.to;
      const obstacles = bow >= 0.3 || isSelfLoop ? boxRects.filter(([name]) => name !== edge.from && name !== edge.to).map(([, rect]) => rect) : [];
      const arrowSkeleton = makeArrowSkeleton(edge, fromRect, fromShape, toRect, toShape, bow, placedByName.has(edge.from), placedByName.has(edge.to), obstacles, diagram.direction);
      // Which of Claude's boxes it hangs on: the page drops it with them when the user erases one.
      const ownerIds = [edge.from, edge.to].filter((name) => placedByName.has(name)).map(claudeElementId);
      arrowSkeleton.customData = { ...(arrowSkeleton.customData as Record<string, unknown> | undefined), curzorOwnerIds: ownerIds };
      skeletons.push(arrowSkeleton);
    }
  }

  // 7. Group frames, then highlights, then notes: a note goes to the first
  //    free spot beside its target, clear of boxes, arrows, lines and frames.
  const groupFrameIds = new Set<string>();
  const otherBoxRects = (memberNames: Set<string>) => [
    ...placedNodes.filter((placed) => !memberNames.has(placed.node.name)).map((placed) => placed.rect),
    ...[...itemRects.values()],
  ];
  for (const group of groups) {
    const members = group.members
      .map((member) => ({ member, rect: boxesByName.get(member) ?? userShapeRects.get(member) }))
      .filter((entry): entry is { member: string; rect: Rect } => entry.rect !== undefined);
    const memberBounds = boundsOf(members.map((entry) => entry.rect));
    if (!memberBounds) continue;
    const padding = 22;
    const frame = { x: memberBounds.x - padding, y: memberBounds.y - padding - 22, width: memberBounds.width + 2 * padding, height: memberBounds.height + 2 * padding + 22 };
    const memberNames = new Set(members.map((entry) => entry.member));
    const frameStyle = { strokeColor: "#868e96", backgroundColor: "transparent", strokeStyle: "dashed", roughness: 1, roundness: { type: 3 } };
    let titleTopLeft: { x: number; y: number };
    if (!otherBoxRects(memberNames).some((rect) => rectsOverlap(frame, rect))) {
      groupFrameIds.add(claudeElementId(group.name));
      // A frame the user dragged stays where they put it (at the size its members need).
      const pinnedFrame = pinnedTopLefts[claudeElementId(group.name)];
      const placedFrame = pinnedFrame ? { ...frame, x: pinnedFrame.x, y: pinnedFrame.y } : frame;
      skeletons.unshift({ id: claudeElementId(group.name), type: "rectangle", ...placedFrame, ...frameStyle });
      titleTopLeft = { x: placedFrame.x + 12, y: placedFrame.y + 6 };
    } else {
      // Its members are apart, with other boxes between them (different
      // ranks of a flowchart): one frame would take those in too. Each
      // member gets its own dashed outline instead, the title over the first.
      const outlinePadding = 12;
      members.forEach(({ member, rect }) => {
        // Every outline is a part of the group (curzor:<group> is only ever the single frame).
        const outlineId = claudeElementId(`${group.name}/outline-${member}`);
        groupFrameIds.add(outlineId);
        const pinnedOutline = pinnedTopLefts[outlineId];
        skeletons.unshift({
          id: outlineId,
          type: "rectangle",
          x: pinnedOutline?.x ?? rect.x - outlinePadding,
          y: pinnedOutline?.y ?? rect.y - outlinePadding,
          width: rect.width + 2 * outlinePadding,
          height: rect.height + 2 * outlinePadding,
          ...frameStyle,
        });
      });
      const firstRect = [...members].sort((first, second) => first.rect.y - second.rect.y || first.rect.x - second.rect.x)[0].rect;
      titleTopLeft = { x: firstRect.x - outlinePadding + 4, y: firstRect.y - outlinePadding - smallFontSize * 1.6 };
    }
    skeletons.push({
      id: claudeElementId(`${group.name}/title`),
      type: "text",
      ...(pinnedTopLefts[claudeElementId(`${group.name}/title`)] ?? titleTopLeft),
      text: group.title,
      fontSize: smallFontSize,
      fontFamily: fontFamilyExcalifont,
      strokeColor: "#868e96",
    });
  }
  for (const extra of diagram.extras) {
    if (extra.kind !== "highlight") continue;
    const targetRect = boxesByName.get(extra.target) ?? userShapeRects.get(extra.target);
    if (!targetRect) continue;
    const padding = 16;
    const pinned = pinnedTopLefts[claudeElementId(extra.name)];
    skeletons.push({
      id: claudeElementId(extra.name),
      type: "ellipse",
      x: pinned?.x ?? targetRect.x - padding * 1.6,
      y: pinned?.y ?? targetRect.y - padding,
      width: targetRect.width + padding * 3.2,
      height: targetRect.height + padding * 2,
      strokeColor: annotationColor,
      backgroundColor: "transparent",
      strokeWidth: 3,
      roughness: 1.5,
      customData: { curzorOwnerIds: placedByName.has(extra.target) ? [claudeElementId(extra.target)] : [] },
    });
  }

  // 8. Title, above everything (frames included).
  const contentBounds = boundsOf(obstacleRectsFromSkeletons(skeletons, groupFrameIds, true));
  if (!isAnnotationCanvas && diagram.title && contentBounds) {
    const pinned = pinnedTopLefts[titleElementId];
    skeletons.push({
      id: titleElementId,
      type: "text",
      x: pinned?.x ?? contentBounds.x,
      y: pinned?.y ?? contentBounds.y - titleFontSize * 1.9,
      text: diagram.title,
      fontSize: titleFontSize,
      fontFamily: fontFamilyExcalifont,
      strokeColor,
    });
  }

  const occupiedRects = [...obstacleRectsFromSkeletons(skeletons, groupFrameIds, false), ...userShapeRects.values()];
  for (const extra of diagram.extras) {
    if (extra.kind === "note") {
      const targetRect = boxesByName.get(extra.target) ?? userShapeRects.get(extra.target);
      if (!targetRect) continue;
      const textSize = estimateTextSize(extra.text, smallFontSize, noteMaximumTextWidth);
      const noteSize = { width: Math.ceil(textSize.width + 28), height: Math.ceil(textSize.height + 22) };
      const pinned = pinnedTopLefts[claudeElementId(extra.name)];
      const noteRect = pinned ? { x: pinned.x, y: pinned.y, ...noteSize } : findFreeSpotBeside(targetRect, noteSize, occupiedRects, diagram.direction);
      occupiedRects.push(noteRect);
      boxesByName.set(extra.name, noteRect);
      skeletons.push({
        id: claudeElementId(extra.name),
        type: "rectangle",
        ...noteRect,
        strokeColor: extra.styleOverride?.strokeColor ?? "#f08c00",
        backgroundColor: extra.styleOverride?.backgroundColor ?? "#fff9db",
        fillStyle: "solid",
        strokeStyle: "dashed",
        roughness: 1,
        roundness: { type: 3 },
        label: { id: claudeElementId(`${extra.name}/label`), text: extra.text, fontSize: smallFontSize, fontFamily: fontFamilyExcalifont },
        customData: { curzorOwnerIds: placedByName.has(extra.target) ? [claudeElementId(extra.target)] : [] },
      });
      const fromPoint = borderPoint(noteRect, "rectangle", center(targetRect));
      const toPoint = borderPoint(targetRect, placedByName.get(extra.target)?.node.shape ?? "rectangle", center(noteRect));
      skeletons.push({
        id: claudeElementId(`${extra.name}/pointer`),
        type: "arrow",
        x: fromPoint.x,
        y: fromPoint.y,
        points: [[0, 0], [toPoint.x - fromPoint.x, toPoint.y - fromPoint.y]],
        strokeColor: extra.styleOverride?.strokeColor ?? "#f08c00",
        strokeStyle: "dotted",
        endArrowhead: "dot",
        roughness: 1,
        // Unbound, so the page moves its ends itself: the start with the note, the end with its target.
        customData: {
          curzorOwnerIds: [claudeElementId(extra.name), ...(placedByName.has(extra.target) ? [claudeElementId(extra.target)] : [])],
          curzorEnds: { start: claudeElementId(extra.name), ...(placedByName.has(extra.target) ? { end: claudeElementId(extra.target) } : {}) },
        },
      });
    } else if (extra.kind === "mark") {
      skeletons.push(...makeMarkSkeletons(extra, diagram.markScale ?? 1, pinnedTopLefts));
    }
  }
  return { skeletons, boxesByName };
}

type DiagramPiece = { nodes: PlacedNode[]; itemNames: string[]; rects: Rect[] };

/**
 * New nodes joined to one of the user's shapes, when they also connect to
 * Claude's drawing from an earlier message: "add a retry path from my box
 * to the client". The earlier drawing stays where it is (moving it would
 * leave the user's own arrows and references behind); only the new part,
 * laid out on its own, goes next to the user's shape. A part that's all
 * new is laid out on its own too, so it never shifts the main drawing's ranks.
 * Flowcharts only: the other layouts have a fixed shape.
 */
function findDetachedNewParts(diagram: CanvasDiagram, userShapeNames: Set<string>): Array<Set<string>> {
  if (diagram.layout !== "flowchart" && diagram.layout !== "free") return [];
  const nodeByName = new Map(diagram.nodes.map((node) => [node.name, node]));
  const neighbours = new Map<string, string[]>();
  for (const edge of diagram.edges) {
    if (!nodeByName.has(edge.from) || !nodeByName.has(edge.to) || edge.from === edge.to) continue;
    neighbours.set(edge.from, [...(neighbours.get(edge.from) ?? []), edge.to]);
    neighbours.set(edge.to, [...(neighbours.get(edge.to) ?? []), edge.from]);
  }
  const collect = (start: string, canEnter: (name: string) => boolean): Set<string> => {
    const found = new Set<string>([start]);
    const pending = [start];
    while (pending.length > 0) {
      for (const neighbour of neighbours.get(pending.pop()!) ?? []) {
        if (found.has(neighbour) || !canEnter(neighbour)) continue;
        found.add(neighbour);
        pending.push(neighbour);
      }
    }
    return found;
  };
  const parts: Array<Set<string>> = [];
  const taken = new Set<string>();
  for (const edge of diagram.edges) {
    const userEnd = userShapeNames.has(edge.from) ? edge.from : userShapeNames.has(edge.to) ? edge.to : null;
    if (!userEnd) continue;
    const claudeEnd = userEnd === edge.from ? edge.to : edge.from;
    if (!nodeByName.has(claudeEnd) || taken.has(claudeEnd)) continue;
    const edgeGeneration = edge.generation ?? 0;
    const isNew = (name: string) => {
      const node = nodeByName.get(name)!;
      return (node.generation ?? 0) >= edgeGeneration && !node.pinnedCenter;
    };
    if (!isNew(claudeEnd)) continue;
    // Laid out on its own even when it's all new, so it never takes a rank in the main drawing.
    const newPart = collect(claudeEnd, isNew);
    newPart.forEach((name) => taken.add(name));
    parts.push(newPart);
  }
  return parts;
}

/**
 * The free nodes, split into pieces joined by arrows (a comparison's items
 * go with their column). With `asOnePiece`, they all move together.
 */
function splitIntoConnectedPieces(
  freeNodes: PlacedNode[],
  edges: CanvasEdge[],
  itemRects: Map<string, Rect>,
  items: Extract<CanvasExtra, { kind: "item" }>[],
  asOnePiece = false,
): DiagramPiece[] {
  if (freeNodes.length === 0) return [];
  const parentOf = new Map(freeNodes.map((placed) => [placed.node.name, placed.node.name]));
  const findRoot = (name: string): string => {
    let current = name;
    while (parentOf.get(current) !== current) current = parentOf.get(current)!;
    return current;
  };
  if (asOnePiece) {
    for (const placed of freeNodes) parentOf.set(findRoot(placed.node.name), findRoot(freeNodes[0].node.name));
  }
  for (const edge of edges) {
    if (parentOf.has(edge.from) && parentOf.has(edge.to) && findRoot(edge.from) !== findRoot(edge.to)) parentOf.set(findRoot(edge.from), findRoot(edge.to));
  }
  // Nodes with no arrows at all stay with the main body (they're the diagram's steps still to be joined).
  const connectedNames = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
  const mainRoot = freeNodes.find((placed) => connectedNames.has(placed.node.name)) ?? freeNodes[0];
  const piecesByRoot = new Map<string, DiagramPiece>();
  for (const placed of freeNodes) {
    const root = connectedNames.has(placed.node.name) || !mainRoot ? findRoot(placed.node.name) : findRoot(mainRoot.node.name);
    if (!piecesByRoot.has(root)) piecesByRoot.set(root, { nodes: [], itemNames: [], rects: [] });
    piecesByRoot.get(root)!.nodes.push(placed);
  }
  for (const piece of piecesByRoot.values()) {
    const nodeNames = new Set(piece.nodes.map((placed) => placed.node.name));
    piece.itemNames = items.filter((item) => nodeNames.has(item.column) && itemRects.has(item.name)).map((item) => item.name);
    piece.rects = [...piece.nodes.map((placed) => placed.rect), ...piece.itemNames.map((itemName) => itemRects.get(itemName)!)];
  }
  return [...piecesByRoot.values()];
}

/**
 * When a piece's node is connected to one of the user's shapes (or a node
 * the user dragged), the piece goes so that node sits next to it: "add the
 * retry path here" extends their drawing. Returns the spots to try, in
 * order (after the shape in the layout direction, below or right of it,
 * above or left, before it); none when the piece isn't joined to anything.
 * Not for an arrow newer than the node it reaches (the user's box was
 * connected to Claude's existing drawing: that stays put), nor a dragged
 * node the piece is older than (dragging one box doesn't pull the rest along).
 */
function findAnchorOffsets(diagram: CanvasDiagram, pieceNodes: PlacedNode[], fixedRects: Map<string, Rect>, pinnedNodes: PlacedNode[]): Array<{ offsetX: number; offsetY: number }> {
  const pieceByName = new Map(pieceNodes.map((placed) => [placed.node.name, placed]));
  const pinnedByName = new Map(pinnedNodes.map((placed) => [placed.node.name, placed.node]));
  for (const edge of diagram.edges) {
    const [fixedName, freeName, freeIsAfter] = fixedRects.has(edge.from) && pieceByName.has(edge.to)
      ? [edge.from, edge.to, true]
      : fixedRects.has(edge.to) && pieceByName.has(edge.from)
        ? [edge.to, edge.from, false]
        : [null, null, false];
    if (!fixedName || !freeName) continue;
    const freeNode = pieceByName.get(freeName)!.node;
    if ((freeNode.generation ?? 0) < (edge.generation ?? 0)) continue;
    const pinnedNode = pinnedByName.get(fixedName);
    if (pinnedNode && (pinnedNode.pinnedGeneration === undefined || (freeNode.generation ?? 0) <= pinnedNode.pinnedGeneration)) continue;
    const fixedRect = fixedRects.get(fixedName)!;
    const freeRect = pieceByName.get(freeName)!.rect;
    const centeredX = fixedRect.x + (fixedRect.width - freeRect.width) / 2;
    const centeredY = fixedRect.y + (fixedRect.height - freeRect.height) / 2;
    const rightOf = fixedRect.x + fixedRect.width + rankGap;
    const leftOf = fixedRect.x - rankGap - freeRect.width;
    const below = fixedRect.y + fixedRect.height + rankGap;
    const above = fixedRect.y - rankGap - freeRect.height;
    const spots =
      diagram.direction === "right"
        ? [
            { x: freeIsAfter ? rightOf : leftOf, y: centeredY },
            { x: centeredX, y: below },
            { x: centeredX, y: above },
            { x: freeIsAfter ? leftOf : rightOf, y: centeredY },
          ]
        : [
            { x: centeredX, y: freeIsAfter ? below : above },
            { x: rightOf, y: centeredY },
            { x: leftOf, y: centeredY },
            { x: centeredX, y: freeIsAfter ? above : below },
          ];
    return spots.map((spot) => ({ offsetX: spot.x - freeRect.x, offsetY: spot.y - freeRect.y }));
  }
  return [];
}

/**
 * What a note must keep clear of, from the skeletons drawn so far: boxes as
 * boxes, a group frame as its four edges (a note can sit inside it), arrows
 * and lines as a string of small squares along them, text as its estimated box.
 * With `asWhole`, frames count as whole boxes (for the title's position).
 */
function obstacleRectsFromSkeletons(skeletons: ElementSkeleton[], groupFrameIds: Set<string>, asWhole: boolean): Rect[] {
  const rects: Rect[] = [];
  for (const skeleton of skeletons) {
    const x = Number(skeleton.x);
    const y = Number(skeleton.y);
    if (skeleton.type === "arrow" || skeleton.type === "line") {
      const points = (skeleton.points as number[][] | undefined) ?? [];
      for (let index = 1; index < points.length; index++) {
        const [startX, startY] = points[index - 1];
        const [endX, endY] = points[index];
        const length = Math.hypot(endX - startX, endY - startY);
        for (let travelled = 0; travelled <= length; travelled += 18) {
          const fraction = length === 0 ? 0 : travelled / length;
          rects.push({ x: x + startX + (endX - startX) * fraction - 8, y: y + startY + (endY - startY) * fraction - 8, width: 16, height: 16 });
        }
      }
    } else if (skeleton.type === "text") {
      const textSize = estimateTextSize(String(skeleton.text ?? ""), Number(skeleton.fontSize ?? smallFontSize), 10_000);
      rects.push({ x, y, width: textSize.width, height: textSize.height });
    } else if (skeleton.width !== undefined && skeleton.height !== undefined) {
      const width = Number(skeleton.width);
      const height = Number(skeleton.height);
      if (groupFrameIds.has(skeleton.id) && !asWhole) {
        const edge = 10;
        rects.push({ x, y, width, height: edge }, { x, y: y + height - edge, width, height: edge }, { x, y, width: edge, height }, { x: x + width - edge, y, width: edge, height });
      } else {
        rects.push({ x, y, width, height });
      }
    }
  }
  return rects;
}

/** A spot for a note next to its target: below, above, right, left (in that order for a left-to-right flow), then further out. */
function findFreeSpotBeside(targetRect: Rect, size: { width: number; height: number }, occupiedRects: Rect[], direction: CanvasDirection): Rect {
  const gap = 34;
  const candidates = (distance: number): Rect[] => {
    const right = { x: targetRect.x + targetRect.width + distance, y: targetRect.y + (targetRect.height - size.height) / 2, ...size };
    const below = { x: targetRect.x + (targetRect.width - size.width) / 2, y: targetRect.y + targetRect.height + distance, ...size };
    const left = { x: targetRect.x - distance - size.width, y: targetRect.y + (targetRect.height - size.height) / 2, ...size };
    const above = { x: targetRect.x + (targetRect.width - size.width) / 2, y: targetRect.y - distance - size.height, ...size };
    // In a left-to-right flow the next node is to the right, so try below first.
    return direction === "right" ? [below, above, right, left] : [right, left, below, above];
  };
  for (let distance = gap; distance < gap + 800; distance += 30) {
    const freeSpot = candidates(distance).find((candidate) => !occupiedRects.some((rect) => rectsOverlap(candidate, rect, 10)));
    if (freeSpot) return freeSpot;
  }
  return candidates(gap + 830)[0];
}

function makeNodeSkeleton(placed: PlacedNode, diagram: CanvasDiagram): ElementSkeleton {
  const { node, rect } = placed;
  const isColumnHeader = diagram.layout === "compare";
  return {
    id: claudeElementId(node.name),
    type: node.shape,
    ...rect,
    strokeColor: node.styleOverride?.strokeColor ?? strokeColor,
    backgroundColor: node.styleOverride?.backgroundColor ?? (node.color ? fillColors[node.color] : isColumnHeader ? fillColors.blue : defaultNodeFill),
    fillStyle: "solid",
    strokeWidth: 2,
    roughness: 1,
    ...(node.shape === "rectangle" ? { roundness: { type: 3 } } : { roundness: { type: 2 } }),
    label: { id: claudeElementId(`${node.name}/label`), text: node.label, fontSize: nodeFontSize, fontFamily: fontFamilyExcalifont },
  };
}

/**
 * An arrow from one box's border to another's. `bow` (a fraction of its
 * length) curves it through a point off the straight line: a loop back
 * arcs around the boxes between, and a pair going both ways bows apart.
 */
function makeArrowSkeleton(
  edge: CanvasEdge,
  fromRect: Rect,
  fromShape: CanvasNodeShape,
  toRect: Rect,
  toShape: CanvasNodeShape,
  bow: number,
  bindsStart: boolean,
  bindsEnd: boolean,
  obstacles: Rect[] = [],
  direction: CanvasDirection = "right",
): ElementSkeleton {
  const name = edgeName(edge);
  const arrowheads = edge.style === "both" ? { startArrowhead: "arrow", endArrowhead: "arrow" } : edge.style === "arrow" ? { endArrowhead: "arrow" } : {};
  const label = edge.label ? { label: { id: claudeElementId(`${name}/label`), text: edge.label, fontSize: smallFontSize, fontFamily: fontFamilyExcalifont } } : {};
  if (edge.from === edge.to) {
    // A loop on one box ("retry"): out of one side and back in, on the
    // first side with room (away from the flow first), its label outside.
    const loopReach = 58;
    const sides: Array<"top" | "bottom" | "right" | "left"> = direction === "down" ? ["right", "left", "top", "bottom"] : ["top", "bottom", "right", "left"];
    const roomFor = (side: "top" | "bottom" | "right" | "left"): Rect =>
      side === "top"
        ? { x: fromRect.x, y: fromRect.y - loopReach - 30, width: fromRect.width, height: loopReach + 30 }
        : side === "bottom"
          ? { x: fromRect.x, y: fromRect.y + fromRect.height, width: fromRect.width, height: loopReach + 30 }
          : side === "right"
            ? { x: fromRect.x + fromRect.width, y: fromRect.y, width: loopReach + 60, height: fromRect.height }
            : { x: fromRect.x - loopReach - 60, y: fromRect.y, width: loopReach + 60, height: fromRect.height };
    const side = sides.find((candidate) => !obstacles.some((obstacle) => rectsOverlap(roomFor(candidate), obstacle, 4))) ?? sides[0];
    const isHorizontalSide = side === "top" || side === "bottom";
    const spanStart = isHorizontalSide ? fromRect.x + fromRect.width * 0.3 : fromRect.y + fromRect.height * 0.25;
    const span = (isHorizontalSide ? fromRect.width : fromRect.height) * (isHorizontalSide ? 0.4 : 0.5);
    const outward = side === "top" || side === "left" ? -loopReach : loopReach;
    const origin =
      side === "top" ? { x: spanStart, y: fromRect.y - 2 }
        : side === "bottom" ? { x: spanStart, y: fromRect.y + fromRect.height + 2 }
          : side === "right" ? { x: fromRect.x + fromRect.width + 2, y: spanStart }
            : { x: fromRect.x - 2, y: spanStart };
    return {
      id: claudeElementId(name),
      type: edge.style === "line" ? "line" : "arrow",
      ...origin,
      points: isHorizontalSide ? [[0, 0], [span / 2, outward], [span, 0]] : [[0, 0], [outward, span / 2], [0, span]],
      strokeColor: edge.styleOverride?.strokeColor ?? strokeColor,
      strokeWidth: 2,
      roughness: 1,
      roundness: { type: 2 },
      ...arrowheads,
      ...label,
      // Unbound: the page moves it with its box.
      customData: { curzorEnds: { start: claudeElementId(edge.from), end: claudeElementId(edge.to) } },
    };
  }
  let start = borderPoint(fromRect, fromShape, center(toRect));
  let end = borderPoint(toRect, toShape, center(fromRect));
  let points: number[][] = [[0, 0]];
  if (bow !== 0) {
    const arc = chooseArcMiddle(start, end, bow, obstacles);
    if (arc.crossings > 0 && bow >= 0.3) {
      // No single bow clears the boxes in between: go around all of them.
      const route = routeAroundBoxes(fromRect, toRect, obstacles, direction);
      start = route[0];
      end = route[route.length - 1];
      points = route.slice(0, -1).map((point) => [point.x - start.x, point.y - start.y]);
    } else {
      points.push([arc.middle.x - start.x, arc.middle.y - start.y]);
    }
  }
  points.push([end.x - start.x, end.y - start.y]);
  return {
    id: claudeElementId(name),
    type: edge.style === "line" ? "line" : "arrow",
    x: start.x,
    y: start.y,
    points,
    strokeColor: edge.styleOverride?.strokeColor ?? strokeColor,
    strokeWidth: 2,
    roughness: 1,
    ...(bow !== 0 ? { roundness: { type: 2 } } : {}),
    ...arrowheads,
    ...(bindsStart ? { start: { id: claudeElementId(edge.from) } } : {}),
    ...(bindsEnd ? { end: { id: claudeElementId(edge.to) } } : {}),
    ...label,
  };
}

/**
 * The point a curved arrow passes through. On the arrow's left by default
 * (a loop back in a left-to-right flow arcs above); for a loop back, the
 * first of both sides and growing bows whose curve clears every box in
 * between, or else the one that crosses the fewest.
 */
function chooseArcMiddle(start: { x: number; y: number }, end: { x: number; y: number }, bow: number, obstacles: Rect[]): { middle: { x: number; y: number }; crossings: number } {
  const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
  const baseDistance = Math.max(bow >= 0.3 ? 70 : 24, length * bow);
  const perpendicularX = (end.y - start.y) / length;
  const perpendicularY = -(end.x - start.x) / length;
  const middleAt = (distance: number, side: number) => ({
    x: (start.x + end.x) / 2 + perpendicularX * distance * side,
    y: (start.y + end.y) / 2 + perpendicularY * distance * side,
  });
  if (obstacles.length === 0) return { middle: middleAt(baseDistance, 1), crossings: 0 };
  // Excalidraw draws a smooth curve through the three points; a quadratic
  // through the same middle point is close enough to test against boxes.
  const crossings = (middle: { x: number; y: number }) => {
    const controlX = 2 * middle.x - (start.x + end.x) / 2;
    const controlY = 2 * middle.y - (start.y + end.y) / 2;
    let count = 0;
    for (const obstacle of obstacles) {
      const inflated = { x: obstacle.x - 10, y: obstacle.y - 10, width: obstacle.width + 20, height: obstacle.height + 20 };
      for (let step = 0.06; step <= 0.94; step += 0.04) {
        const remaining = 1 - step;
        const pointX = remaining * remaining * start.x + 2 * remaining * step * controlX + step * step * end.x;
        const pointY = remaining * remaining * start.y + 2 * remaining * step * controlY + step * step * end.y;
        if (pointX > inflated.x && pointX < inflated.x + inflated.width && pointY > inflated.y && pointY < inflated.y + inflated.height) {
          count += 1;
          break;
        }
      }
    }
    return count;
  };
  let bestMiddle = middleAt(baseDistance, 1);
  let fewestCrossings = Number.POSITIVE_INFINITY;
  for (const factor of [1, 1.5, 2.1, 2.9, 4]) {
    for (const side of [1, -1]) {
      const middle = middleAt(baseDistance * factor, side);
      const count = crossings(middle);
      if (count === 0) return { middle, crossings: 0 };
      if (count < fewestCrossings) {
        fewestCrossings = count;
        bestMiddle = middle;
      }
    }
  }
  return { middle: bestMiddle, crossings: fewestCrossings };
}

/**
 * A loop back that no bow clears: out of the source's outer side, along a
 * lane past every box between the two, and back into the target. Left to
 * right the lane runs above (or below) the boxes; top to bottom, beside them.
 * The lane on the side with fewer boxes in the way wins.
 */
function routeAroundBoxes(fromRect: Rect, toRect: Rect, obstacles: Rect[], direction: CanvasDirection): Array<{ x: number; y: number }> {
  const laneGap = 40;
  const spanned = (rect: Rect) =>
    direction === "right"
      ? rect.x + rect.width > Math.min(fromRect.x, toRect.x) && rect.x < Math.max(fromRect.x + fromRect.width, toRect.x + toRect.width)
      : rect.y + rect.height > Math.min(fromRect.y, toRect.y) && rect.y < Math.max(fromRect.y + fromRect.height, toRect.y + toRect.height);
  const between = [fromRect, toRect, ...obstacles.filter(spanned)];
  const candidates =
    direction === "right"
      ? [
          { lane: Math.min(...between.map((rect) => rect.y)) - laneGap, isAbove: true },
          { lane: Math.max(...between.map((rect) => rect.y + rect.height)) + laneGap, isAbove: false },
        ]
      : [
          { lane: Math.max(...between.map((rect) => rect.x + rect.width)) + laneGap, isAbove: false },
          { lane: Math.min(...between.map((rect) => rect.x)) - laneGap, isAbove: true },
        ];
  const routeFor = ({ lane, isAbove }: { lane: number; isAbove: boolean }) => {
    if (direction === "right") {
      const startPoint = { x: fromRect.x + fromRect.width / 2, y: isAbove ? fromRect.y : fromRect.y + fromRect.height };
      const endPoint = { x: toRect.x + toRect.width / 2, y: isAbove ? toRect.y : toRect.y + toRect.height };
      return [startPoint, { x: startPoint.x, y: lane }, { x: endPoint.x, y: lane }, endPoint];
    }
    const startPoint = { x: isAbove ? fromRect.x : fromRect.x + fromRect.width, y: fromRect.y + fromRect.height / 2 };
    const endPoint = { x: isAbove ? toRect.x : toRect.x + toRect.width, y: toRect.y + toRect.height / 2 };
    return [startPoint, { x: lane, y: startPoint.y }, { x: lane, y: endPoint.y }, endPoint];
  };
  const crossingsOf = (route: Array<{ x: number; y: number }>) =>
    obstacles.filter((obstacle) =>
      route.slice(1).some((point, index) => {
        const previous = route[index];
        for (let step = 0; step <= 1; step += 0.05) {
          const x = previous.x + (point.x - previous.x) * step;
          const y = previous.y + (point.y - previous.y) * step;
          if (x > obstacle.x && x < obstacle.x + obstacle.width && y > obstacle.y && y < obstacle.y + obstacle.height) return true;
        }
        return false;
      }),
    ).length;
  const routes = candidates.map(routeFor);
  return routes.reduce((best, route) => (crossingsOf(route) < crossingsOf(best) ? route : best), routes[0]);
}

/** Lifelines under each party, and one horizontal message per arrow, going down in the order written. */
function makeSequenceElements(diagram: CanvasDiagram, placedByName: Map<string, PlacedNode>): ElementSkeleton[] {
  const skeletons: ElementSkeleton[] = [];
  const messages = diagram.edges.filter((edge) => placedByName.has(edge.from) && placedByName.has(edge.to));
  const headerBottom = Math.max(0, ...[...placedByName.values()].map((placed) => placed.rect.y + placed.rect.height));
  const messageSpacing = 64;
  const lifelineBottom = headerBottom + 50 + Math.max(1, messages.length) * messageSpacing;
  for (const placed of placedByName.values()) {
    const lifelineX = placed.rect.x + placed.rect.width / 2;
    skeletons.push({
      id: claudeElementId(`${placed.node.name}/lifeline`),
      type: "line",
      x: lifelineX,
      y: placed.rect.y + placed.rect.height,
      points: [[0, 0], [0, lifelineBottom - (placed.rect.y + placed.rect.height)]],
      strokeColor: "#868e96",
      strokeStyle: "dashed",
      roughness: 0,
    });
  }
  // Each message needs its own element: the store names repeats a>b~2, and
  // any repeat that still shares a name (written straight to the layout) gets one here.
  const usedNames = new Set<string>();
  messages.forEach((edge, index) => {
    let name = edgeName(edge);
    for (let occurrence = 2; usedNames.has(name); occurrence++) name = `${edgeName(edge)}~${occurrence}`;
    usedNames.add(name);
    const fromX = center(placedByName.get(edge.from)!.rect).x;
    const toX = center(placedByName.get(edge.to)!.rect).x;
    const y = headerBottom + 50 + index * messageSpacing;
    const isSelfMessage = edge.from === edge.to;
    skeletons.push({
      id: claudeElementId(name),
      type: "arrow",
      x: fromX,
      y,
      points: isSelfMessage ? [[0, 0], [60, 0], [60, 28], [4, 28]] : [[0, 0], [toX - fromX, 0]],
      strokeColor: edge.styleOverride?.strokeColor ?? strokeColor,
      strokeWidth: 2,
      roughness: 1,
      endArrowhead: edge.style === "line" ? null : "arrow",
      ...(edge.style === "both" ? { startArrowhead: "arrow" } : {}),
      ...(edge.label ? { label: { id: claudeElementId(`${name}/label`), text: edge.label, fontSize: smallFontSize, fontFamily: fontFamilyExcalifont } } : {}),
    });
  });
  return skeletons;
}

function makeTimelineAxis(placedNodes: PlacedNode[]): ElementSkeleton[] {
  if (placedNodes.length === 0) return [];
  // Events alternate above (even) and below (odd) the axis; the axis runs between the rows.
  const aboveNodes = placedNodes.filter((_, index) => index % 2 === 0);
  const belowNodes = placedNodes.filter((_, index) => index % 2 === 1);
  const aboveBottom = Math.max(...aboveNodes.map((placed) => placed.rect.y + placed.rect.height));
  const axisY = belowNodes.length > 0 ? (aboveBottom + Math.min(...belowNodes.map((placed) => placed.rect.y))) / 2 : aboveBottom + 60;
  const centers = placedNodes.map((placed) => center(placed.rect).x);
  const minX = Math.min(...centers) - 80;
  const maxX = Math.max(...centers) + 80;
  const skeletons: ElementSkeleton[] = [
    { id: claudeElementId("_timeline/axis"), type: "arrow", x: minX, y: axisY, points: [[0, 0], [maxX - minX, 0]], strokeColor, strokeWidth: 2, roughness: 1, endArrowhead: "arrow" },
  ];
  for (const placed of placedNodes) {
    const isAboveAxis = placed.rect.y + placed.rect.height <= axisY;
    const tickStartY = isAboveAxis ? placed.rect.y + placed.rect.height : axisY;
    const tickEndY = isAboveAxis ? axisY : placed.rect.y;
    skeletons.push({
      id: claudeElementId(`${placed.node.name}/tick`),
      type: "line",
      x: center(placed.rect).x,
      y: tickStartY,
      points: [[0, 0], [0, tickEndY - tickStartY]],
      strokeColor: "#868e96",
      roughness: 0,
    });
  }
  return skeletons;
}

/** Marks over a screenshot or the live screen, sized by `scale`, labels kept inside the mark's bounds. */
function makeMarkSkeletons(mark: Extract<CanvasExtra, { kind: "mark" }>, scale: number, pinnedTopLefts: Record<string, { x: number; y: number }> = {}): ElementSkeleton[] {
  const id = claudeElementId(mark.name);
  /** The user dragged it: it stays where they put it. */
  const keepPinned = (skeleton: ElementSkeleton) => {
    const pinned = pinnedTopLefts[skeleton.id];
    if (pinned) {
      skeleton.x = pinned.x;
      skeleton.y = pinned.y;
    }
    return skeleton;
  };
  const fontSize = Math.round(nodeFontSize * scale);
  const strokeWidth = Math.max(2, Math.round(4 * scale * 10) / 10);
  const bounds = mark.bounds ?? null;
  const labelBox = (text: string, anchorX: number, anchorY: number): ElementSkeleton => {
    const textSize = estimateTextSize(text, fontSize, 260 * scale);
    const width = Math.ceil(textSize.width + 24 * scale);
    const height = Math.ceil(textSize.height + 14 * scale);
    return {
      id: `${id}/label`,
      type: "rectangle",
      x: anchorX,
      y: anchorY,
      width,
      height,
      strokeColor: annotationColor,
      backgroundColor: "#ffffff",
      fillStyle: "solid",
      strokeWidth: Math.max(2, strokeWidth / 2),
      roughness: 0,
      roundness: { type: 3 },
      label: { id: `${id}/label-text`, text, fontSize, fontFamily: fontFamilyExcalifont, strokeColor: annotationColor },
    };
  };
  /** Moves a label back inside the mark's image or display. */
  const keepInside = (label: ElementSkeleton) => {
    if (!bounds) return label;
    const width = Number(label.width);
    const height = Number(label.height);
    label.x = Math.min(Math.max(Number(label.x), bounds.x + 4), bounds.x + bounds.width - width - 4);
    label.y = Math.min(Math.max(Number(label.y), bounds.y + 4), bounds.y + bounds.height - height - 4);
    return label;
  };
  const [first, second, third, fourth] = mark.values;
  switch (mark.shape) {
    case "circle":
    case "box": {
      const rect = { x: Math.min(first, third), y: Math.min(second, fourth), width: Math.abs(third - first), height: Math.abs(fourth - second) };
      const padding = (mark.shape === "circle" ? 14 : 6) * scale;
      const outline: ElementSkeleton = {
        id,
        type: mark.shape === "circle" ? "ellipse" : "rectangle",
        x: rect.x - padding,
        y: rect.y - padding,
        width: rect.width + 2 * padding,
        height: rect.height + 2 * padding,
        strokeColor: annotationColor,
        backgroundColor: "transparent",
        strokeWidth,
        roughness: 1,
      };
      if (!mark.label) return [keepPinned(outline)];
      const label = labelBox(mark.label, rect.x - padding, rect.y - padding);
      // Just above the outline; else just below it; else beside it (right,
      // then left); inside its top edge only when nothing else fits. (Inside
      // would cover what's circled, e.g. a button under the menu bar.)
      const labelWidth = Number(label.width);
      const labelHeight = Number(label.height);
      const area = bounds ?? { x: Number.NEGATIVE_INFINITY, y: 0, width: Number.POSITIVE_INFINITY, height: Number.POSITIVE_INFINITY };
      const fits = (x: number, y: number) => x >= area.x && y >= area.y && x + labelWidth <= area.x + area.width && y + labelHeight <= area.y + area.height;
      const outlineRight = rect.x + rect.width + padding;
      const outlineBottom = rect.y + rect.height + padding;
      const spots = [
        { x: rect.x - padding, y: rect.y - padding - labelHeight - 8 * scale },
        { x: rect.x - padding, y: outlineBottom + 8 * scale },
        { x: outlineRight + 8 * scale, y: rect.y - padding },
        { x: rect.x - padding - labelWidth - 8 * scale, y: rect.y - padding },
      ];
      const spot = spots.find((candidate) => fits(candidate.x, candidate.y)) ?? { x: rect.x - padding, y: rect.y + 4 * scale };
      label.x = spot.x;
      label.y = spot.y;
      return [keepPinned(outline), keepPinned(keepInside(label))];
    }
    case "arrow-to": {
      // The label sits up and to the left of the spot (or wherever there's room), the arrow runs from it to the spot.
      const labelSkeleton = labelBox(mark.label ?? "Here", first - 190 * scale, second - 120 * scale);
      const minimumX = bounds?.x ?? 0;
      const minimumY = bounds?.y ?? 0;
      if (Number(labelSkeleton.x) < minimumX) labelSkeleton.x = first + 70 * scale;
      if (Number(labelSkeleton.y) < minimumY) labelSkeleton.y = second + 70 * scale;
      keepPinned(keepInside(labelSkeleton));
      const labelRect = { x: Number(labelSkeleton.x), y: Number(labelSkeleton.y), width: Number(labelSkeleton.width), height: Number(labelSkeleton.height) };
      const fromPoint = borderPoint(labelRect, "rectangle", { x: first, y: second });
      return [
        labelSkeleton,
        {
          id,
          type: "arrow",
          x: fromPoint.x,
          y: fromPoint.y,
          points: [[0, 0], [first - fromPoint.x, second - fromPoint.y]],
          strokeColor: annotationColor,
          strokeWidth,
          roughness: 1,
          endArrowhead: "arrow",
          // Its start follows the label box when the user drags it.
          customData: { curzorEnds: { start: `${id}/label` } },
        },
      ];
    }
    case "label":
      return [keepPinned(keepInside({ ...labelBox(mark.label ?? "", first, second), id }))];
    case "line":
      return [{ id, type: "line", x: first, y: second, points: [[0, 0], [third - first, fourth - second]], strokeColor: annotationColor, strokeWidth, roughness: 1 }];
  }
}
