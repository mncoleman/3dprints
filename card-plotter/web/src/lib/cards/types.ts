/** A point in card millimetres: x right, y DOWN from the card's top-left corner. */
export type Pt = [number, number];
/** One pen-down polyline. A single-point stroke is a dot. */
export type Stroke = Pt[];

export interface Run {
  text: string;
  bold: boolean;
}

export type Align = "left" | "center" | "right";

export type BlockType = "h1" | "h2" | "h3" | "p" | "ul" | "ol";

export interface Block {
  type: BlockType;
  runs: Run[];
  /** List nesting depth, 0 = top level. */
  indent?: number;
  /** Item number for `ol` blocks. */
  num?: number;
  /** Horizontal alignment; absent = left. */
  align?: Align;
}

/** How a picture is turned into pen lines. */
export type ImageStyle = "outline" | "shaded";

/**
 * A picture placed on one card side. x/y/w/h are millimetres in the PAGE frame (the same frame the text
 * is laid out in, before the portrait rotation). `id` names a stored grayscale working copy (card_images);
 * the pen strokes are always rebuilt from it on the server, never stored or accepted from a client.
 */
export interface CardImage {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  style: ImageStyle;
  /** 0..100. Outline: more edges and finer lines. Shaded: closer hatching. */
  detail: number;
}

/** What a design stores per side. Markdown is the source of truth; blocks are derived. */
export interface CardDoc {
  markdown: string;
  /** Pictures on this side. Absent on older designs and on markdown-only (MCP) cards. */
  images?: CardImage[];
}
