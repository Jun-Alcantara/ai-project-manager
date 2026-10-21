import type { Element, ElementContent, Root } from "hast";

/** Two or more images that sat next to each other, as one block of tiles. */
const IMAGE_GRID_CLASSES = [
  "my-2",
  "grid",
  "grid-cols-[repeat(auto-fill,minmax(7rem,1fr))]",
  "gap-2",
];

/** Anything whose `children` the grid pass walks: the root, or an element. */
type HastContainer = { children: ElementContent[] };

/** The images of a paragraph that holds nothing else, or null. */
function paragraphImages(node: ElementContent): Element[] | null {
  if (node.type !== "element" || node.tagName !== "p") return null;
  const images: Element[] = [];
  for (const child of node.children) {
    if (child.type === "element" && child.tagName === "img") {
      images.push(child);
    } else if (
      !(child.type === "element" && child.tagName === "br") &&
      !(child.type === "text" && !child.value.trim())
    ) {
      return null;
    }
  }
  return images.length > 0 ? images : null;
}

function groupAdjacentImages(parent: HastContainer) {
  const children: ElementContent[] = [];
  // The run being gathered: its nodes as they stood, to put back untouched if
  // it turns out to hold a single image, and the images found in it.
  let run: ElementContent[] = [];
  let images: Element[] = [];

  const endRun = () => {
    if (images.length > 1) {
      children.push({
        type: "element",
        tagName: "div",
        properties: { className: IMAGE_GRID_CLASSES },
        children: images.map((image) => ({
          ...image,
          properties: { ...image.properties, dataGridTile: true },
        })),
      });
    } else {
      children.push(...run);
    }
    run = [];
    images = [];
  };

  for (const child of parent.children) {
    const found = paragraphImages(child);
    if (found) {
      run.push(child);
      images.push(...found);
    } else if (run.length > 0 && child.type === "text" && !child.value.trim()) {
      // The line break between two paragraphs does not end a run.
      run.push(child);
    } else {
      endRun();
      // Into quotes and list items as well, but never into code.
      if (child.type === "element" && child.tagName !== "pre") {
        groupAdjacentImages(child);
      }
      children.push(child);
    }
  }
  endRun();
  parent.children = children;
}

/**
 * Gathers images that sit next to each other into a grid of thumbnails, and
 * marks each one `dataGridTile` so the renderer can draw it as a tile.
 *
 * The comment box writes every image as a paragraph of its own, and an agent
 * posting over MCP tends to put several on consecutive lines, which markdown
 * folds into one paragraph. Either way a run of paragraphs holding nothing but
 * images is a set of screenshots, and stacked at full height a set pushes the
 * rest of the thread off the screen. A lone image is left as it is, and text
 * between two sets keeps them apart, so each stays where its author put it.
 *
 * Done on the rendered tree rather than on the stored markdown, so comments
 * posted before the grid existed get it too.
 */
export function rehypeImageGrid() {
  // Markdown never produces a doctype — the one thing a root can hold that an
  // element cannot — so the root walks the same as any other container.
  return (tree: Root) => groupAdjacentImages(tree as HastContainer);
}
