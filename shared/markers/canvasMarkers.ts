// The canvas markers Claude writes in its reply (Phase 5: drawing to teach).
// See replyMarkers.ts for how markers are streamed out of the text, and
// canvasLayout.ts for how named building blocks become a clean diagram.
//
// Opening a canvas:
//   [[canvas:new board|DNS resolution]]                 a blank board, default layout (flowchart, left to right)
//   [[canvas:new board flowchart down|How DNS works]]   with a layout: flowchart right|down, sequence,
//                                                       timeline, stack, compare, cycle, tree, free
//   [[canvas:new screenshot 3|Where the error is]]      annotate screenshot 3 (display 1; "screenshot 3 display 2")
//   [[canvas:new live|The color page]]                  draw over the live screen (needs a screenshot from this turn)
//   [[canvas:open 2]]   [[canvas:layout tree]]   [[canvas:clear]]   [[canvas:close]]
//
// Building blocks (names are Claude's: short, lowercase, unique in the canvas):
//   [[draw:node resolver|Recursive resolver]]           a box (|shape=ellipse|diamond, |under=parent for trees, |color=blue)
//   [[draw:arrow browser>resolver|asks]]                an arrow (label optional); a<>b two-way, a-b a plain line
//   [[draw:note resolver|Caches answers for a while]]   a callout beside an element
//   [[draw:highlight resolver]]                          circle an element
//   [[draw:group servers|DNS servers|root,tld,auth]]    a dashed frame around elements, titled
//   [[draw:column tcp|TCP]]  [[draw:item tcp|Reliable]] a comparison: columns, and items under them
//   [[draw:edit resolver|Your ISP's resolver]]          relabel
//   [[draw:remove cache]]
//
// Over a screenshot or the live screen, coordinates like point markers
// (screenshot, display, then pixels in that display's image):
//   [[draw:circle 3,1,120,80,480,300|Color wheels]]    an ellipse around a region, labelled
//   [[draw:box 3,1,120,80,480,300|Lift]]               a rectangle around a region
//   [[draw:arrow-to 3,1,250,190|This one]]             an arrow pointing at a spot, from a label
//   [[draw:label 3,1,250,190|Gamma]]                   a text label at a spot
//   [[draw:line 3,1,100,400,600,400]]                  a line (underline, connector)
//
// Every element is built up when the voice reaches the sentence before its
// marker (the same timing as pointing), so markers go right after the
// sentence that mentions each thing.

export type CanvasLayoutKind = "flowchart" | "sequence" | "timeline" | "stack" | "compare" | "cycle" | "tree" | "free";
export type CanvasDirection = "right" | "down";
export type CanvasNodeShape = "rectangle" | "ellipse" | "diamond";
export type CanvasEdgeStyle = "arrow" | "both" | "line";
export type CanvasColorName = "blue" | "green" | "orange" | "red" | "purple" | "gray";

export const canvasColorNames: CanvasColorName[] = ["blue", "green", "orange", "red", "purple", "gray"];

export type CanvasBackgroundRequest =
  | { kind: "board" }
  | { kind: "screenshot"; screenshotNumber: number; displayNumber: number }
  | { kind: "live" };

/** A region or spot in a screenshot display's image pixels. */
export type ImageCoordinates = {
  screenshotNumber: number;
  displayNumber: number;
  values: number[];
};

export type CanvasMarker =
  | { action: "new"; background: CanvasBackgroundRequest; layout: CanvasLayoutKind | null; direction: CanvasDirection | null; title: string }
  | { action: "open"; canvasNumber: number }
  | { action: "layout"; layout: CanvasLayoutKind; direction: CanvasDirection | null }
  | { action: "clear" }
  | { action: "close" };

export type DrawMarker =
  | { action: "node"; name: string; label: string; shape: CanvasNodeShape | null; parent: string | null; color: CanvasColorName | null }
  /** `occurrence`: a>b~2 names the second message between the same two in a sequence (to carry it on). */
  | { action: "arrow"; from: string; to: string; style: CanvasEdgeStyle; label: string | null; occurrence?: number }
  | { action: "note"; target: string; text: string }
  | { action: "highlight"; target: string }
  | { action: "group"; name: string; title: string; members: string[] }
  | { action: "column"; name: string; title: string }
  | { action: "item"; column: string; text: string }
  | { action: "edit"; name: string; label: string }
  | { action: "remove"; name: string }
  | { action: "mark"; shape: "circle" | "box" | "arrow-to" | "label" | "line"; coordinates: ImageCoordinates; label: string | null };

const layoutKinds: CanvasLayoutKind[] = ["flowchart", "sequence", "timeline", "stack", "compare", "cycle", "tree", "free"];
/** Claude's names: start with a letter or digit (names starting "_" are the bridge's: _n1, _m1…). */
const elementNamePattern = /^[a-z0-9](?:[a-z0-9_\-]{0,30}[a-z0-9_])?$/i;
/**
 * What edit and remove may name: one of Claude's names, one of the bridge's
 * (_n1, _h1, _i1, _m1), the user's (u1), or an arrow (a>b, or a>b~2 for the
 * second message between the same two in a sequence).
 */
const targetNamePattern = /^(?:_?[a-z0-9][a-z0-9_\-]{0,31})(?:>[a-z0-9][a-z0-9_\-]{0,31}(?:~\d+)?)?$/i;

/** "Recursive Resolver!" → nothing; names are what Claude wrote, lowercased. */
function normalizedElementName(rawName: string): string | null {
  const name = rawName.trim().toLowerCase();
  return elementNamePattern.test(name) ? name : null;
}

function normalizedTargetName(rawName: string): string | null {
  const name = rawName.trim().toLowerCase().replace(/\s*(?:->|>)\s*/, ">");
  return targetNamePattern.test(name) ? name : null;
}

function splitMarker(rawMarker: string, expectedName: string): { head: string; fields: string[] } | null {
  if (!rawMarker.startsWith("[[") || !rawMarker.endsWith("]]")) return null;
  const inner = rawMarker.slice(2, -2);
  const colonIndex = inner.indexOf(":");
  if (colonIndex === -1 || inner.slice(0, colonIndex).trim() !== expectedName) return null;
  const parts = inner.slice(colonIndex + 1).split("|").map((part) => part.trim());
  return { head: parts[0] ?? "", fields: parts.slice(1) };
}

/** Options like shape=ellipse come after the text; everything else is text. */
function separateOptions(fields: string[]): { texts: string[]; options: Map<string, string> } {
  const texts: string[] = [];
  const options = new Map<string, string>();
  for (const field of fields) {
    const optionMatch = /^(shape|under|color)\s*=\s*(.+)$/i.exec(field);
    if (optionMatch) options.set(optionMatch[1].toLowerCase(), optionMatch[2].trim().toLowerCase());
    else if (field.length > 0) texts.push(field);
  }
  return { texts, options };
}

function clipText(text: string, maximumLength: number): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length <= maximumLength ? singleLine : `${singleLine.slice(0, maximumLength - 1).trimEnd()}…`;
}

export function parseCanvasMarker(rawMarker: string): CanvasMarker | null {
  const parts = splitMarker(rawMarker, "canvas");
  if (!parts) return null;
  const words = parts.head.toLowerCase().split(/\s+/).filter(Boolean);
  const verb = words[0];
  const title = clipText(parts.fields.join(" | ") || "Canvas", 80);

  if (verb === "new") {
    const kind = words[1] ?? "board";
    if (kind === "board") {
      const layout = (layoutKinds as string[]).includes(words[2] ?? "") ? (words[2] as CanvasLayoutKind) : null;
      const direction = words[3] === "down" ? "down" : words[3] === "right" ? "right" : null;
      return { action: "new", background: { kind: "board" }, layout, direction, title };
    }
    if (kind === "screenshot") {
      const screenshotNumber = Number(words[2]);
      if (!Number.isInteger(screenshotNumber) || screenshotNumber < 1) return null;
      const displayNumber = words[3] === "display" && Number.isInteger(Number(words[4])) ? Number(words[4]) : 1;
      return { action: "new", background: { kind: "screenshot", screenshotNumber, displayNumber }, layout: "free", direction: null, title };
    }
    if (kind === "live") return { action: "new", background: { kind: "live" }, layout: "free", direction: null, title };
    return null;
  }
  if (verb === "open") {
    const canvasNumber = Number(words[1]);
    return Number.isInteger(canvasNumber) && canvasNumber >= 1 ? { action: "open", canvasNumber } : null;
  }
  if (verb === "layout") {
    const layout = words[1] as CanvasLayoutKind;
    if (!layoutKinds.includes(layout)) return null;
    const direction = words[2] === "down" ? "down" : words[2] === "right" ? "right" : null;
    return { action: "layout", layout, direction };
  }
  if (verb === "clear") return { action: "clear" };
  if (verb === "close") return { action: "close" };
  return null;
}

/** "3,1,120,80" → the screenshot, display and numbers; null when malformed. */
function parseImageCoordinates(text: string, valueCount: number): ImageCoordinates | null {
  const numbers = text.split(",").map((part) => Number(part.trim()));
  if (numbers.length !== valueCount + 2 || numbers.some((value) => !Number.isFinite(value))) return null;
  const [screenshotNumber, displayNumber, ...values] = numbers;
  if (!Number.isInteger(screenshotNumber) || !Number.isInteger(displayNumber) || screenshotNumber < 1 || displayNumber < 1) return null;
  return { screenshotNumber, displayNumber, values };
}

export function parseDrawMarker(rawMarker: string): DrawMarker | null {
  const parts = splitMarker(rawMarker, "draw");
  if (!parts) return null;
  const spaceIndex = parts.head.search(/\s/);
  const verb = (spaceIndex === -1 ? parts.head : parts.head.slice(0, spaceIndex)).toLowerCase();
  const argument = spaceIndex === -1 ? "" : parts.head.slice(spaceIndex + 1).trim();
  const { texts, options } = separateOptions(parts.fields);
  const firstText = texts.length > 0 ? texts.join(" | ") : null;

  switch (verb) {
    case "node": {
      const name = normalizedElementName(argument);
      if (!name) return null;
      const shapeOption = options.get("shape");
      const shape: CanvasNodeShape | null =
        shapeOption === "ellipse" || shapeOption === "circle" ? "ellipse" : shapeOption === "diamond" ? "diamond" : shapeOption ? "rectangle" : null;
      const colorOption = options.get("color") as CanvasColorName | undefined;
      return {
        action: "node",
        name,
        label: clipText(firstText ?? argument, 80),
        shape,
        parent: options.has("under") ? normalizedElementName(options.get("under")!) : null,
        color: colorOption && canvasColorNames.includes(colorOption) ? colorOption : null,
      };
    }
    case "arrow": {
      // a>b, a->b (arrow), a<>b, a<->b (both ways), a-b, a--b (a line). Names
      // never end in "-", so "a->b" is a to b, not a- to b.
      // A repeated message in a sequence can be named a>b~2 (as the canvas note lists it).
      const arrowMatch = /^([a-z0-9](?:[a-z0-9_\-]*[a-z0-9_])?)\s*(<->|<>|->|>|--|-)\s*([a-z0-9](?:[a-z0-9_\-]*[a-z0-9_])?)(?:~(\d{1,3}))?$/i.exec(argument);
      if (!arrowMatch) return null;
      const from = normalizedElementName(arrowMatch[1]);
      const to = normalizedElementName(arrowMatch[3]);
      if (!from || !to) return null;
      const connector = arrowMatch[2];
      const style: CanvasEdgeStyle = connector === "<>" || connector === "<->" ? "both" : connector === "-" || connector === "--" ? "line" : "arrow";
      const occurrence = arrowMatch[4] ? Number(arrowMatch[4]) : undefined;
      return { action: "arrow", from, to, style, label: firstText ? clipText(firstText, 40) : null, ...(occurrence && occurrence >= 2 ? { occurrence } : {}) };
    }
    case "note": {
      const target = normalizedElementName(argument);
      if (!target || !firstText) return null;
      return { action: "note", target, text: clipText(firstText, 140) };
    }
    case "highlight": {
      const target = normalizedElementName(argument);
      return target ? { action: "highlight", target } : null;
    }
    case "group": {
      const name = normalizedElementName(argument);
      if (!name || texts.length < 2) return null;
      const members = texts[texts.length - 1].split(",").map((member) => normalizedElementName(member)).filter((member): member is string => member !== null);
      if (members.length === 0) return null;
      return { action: "group", name, title: clipText(texts.slice(0, -1).join(" | "), 50), members };
    }
    case "column": {
      const name = normalizedElementName(argument);
      return name ? { action: "column", name, title: clipText(firstText ?? argument, 40) } : null;
    }
    case "item": {
      const column = normalizedElementName(argument);
      if (!column || !firstText) return null;
      return { action: "item", column, text: clipText(firstText, 80) };
    }
    case "edit": {
      const name = normalizedTargetName(argument);
      if (!name || !firstText) return null;
      return { action: "edit", name, label: clipText(firstText, 80) };
    }
    case "remove": {
      const name = normalizedTargetName(argument);
      return name ? { action: "remove", name } : null;
    }
    case "circle":
    case "box":
    case "line": {
      const coordinates = parseImageCoordinates(argument, 4);
      if (!coordinates) return null;
      return { action: "mark", shape: verb, coordinates, label: firstText ? clipText(firstText, 50) : null };
    }
    case "arrow-to":
    case "label": {
      const coordinates = parseImageCoordinates(argument, 2);
      if (!coordinates) return null;
      if (verb === "label" && !firstText) return null;
      return { action: "mark", shape: verb, coordinates, label: firstText ? clipText(firstText, 50) : null };
    }
    default:
      return null;
  }
}
