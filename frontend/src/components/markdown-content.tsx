"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Highlight, themes } from "prism-react-renderer";
import { ClipboardIcon } from "@heroicons/react/24/outline";
import {
  ImageLightbox,
  type LightboxGallery,
} from "@/components/image-lightbox";
import { taskIdFromMentionHref, userIdFromMentionHref } from "@/lib/mentions";
import { rehypeImageGrid } from "@/lib/rehype-image-grid";

function extractCodeText(children: React.ReactNode): string {
  if (typeof children === "string") return children;
  if (Array.isArray(children))
    return children.map((c) => (typeof c === "string" ? c : "")).join("");
  return "";
}

function CodeBlock({ language, code }: { language?: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="group relative my-2 rounded-md border border-border overflow-hidden">
      <div className="flex items-center justify-between bg-surface px-3 py-1.5 border-b border-border">
        <span className="text-[11px] text-muted font-mono">
          {language || "text"}
        </span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 text-[11px] text-muted hover:text-foreground transition-colors"
        >
          {copied ? (
            <span className="text-[11px]">Copied!</span>
          ) : (
            <>
              <ClipboardIcon aria-hidden="true" className="size-3" />
              Copy
            </>
          )}
        </button>
      </div>
      <Highlight
        theme={themes.vsDark}
        code={code.trimEnd()}
        language={language || "text"}
      >
        {({ style, tokens, getLineProps, getTokenProps }) => (
          <pre
            className="overflow-x-auto p-3 text-[13px] leading-relaxed"
            style={style}
          >
            <code>
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line, key: i })}>
                  {line.map((token, key) => (
                    <span key={key} {...getTokenProps({ token, key })} />
                  ))}
                </div>
              ))}
            </code>
          </pre>
        )}
      </Highlight>
    </div>
  );
}

const IMAGE_GRID_PLUGINS = [rehypeImageGrid];

export function MarkdownContent({
  content,
  zoomableImages = false,
}: {
  content: string;
  /**
   * Renders each image as a button that opens it full size, and gathers
   * images that sit next to each other into a grid of thumbnails. Off by
   * default: somewhere like a comment thread, where an image is squeezed into
   * a narrow column and clipped, it is the only way to actually see one; a
   * body of prose on a full-width page has no such problem.
   */
  zoomableImages?: boolean;
}) {
  const [zoomed, setZoomed] = useState<LightboxGallery | null>(null);
  // Every image button in this body, in order, as it stood when the viewer
  // opened — so closing can hand focus back to the thumbnail of whichever
  // image was last on screen, rather than dropping a keyboard reader at the
  // top of the card.
  const zoomButtons = useRef<HTMLButtonElement[]>([]);
  const bodyRef = useRef<HTMLDivElement>(null);

  /**
   * Memoised, and every renderer in here closes over nothing that changes.
   *
   * React compares element *types*, and these functions are the types of the
   * nodes react-markdown builds. Rebuilding them each render makes every node
   * a different type, which remounts the whole rendered body — losing the
   * focused image button on the way, the moment the viewer it opened tells
   * this component to re-render.
   */
  const components = useMemo<Components>(() => {
    /**
     * Opens the viewer on `trigger`, with the rest of this body's images to
     * step through. Read off the page at the moment of the click rather than
     * collected while rendering: the order on screen is the order they are
     * read in, and a body folded behind "Show more" still has them all.
     */
    const openZoom = (trigger: HTMLButtonElement) => {
      const buttons = Array.from(
        bodyRef.current?.querySelectorAll<HTMLButtonElement>(
          "button[data-zoomable-image]",
        ) ?? [trigger],
      );
      zoomButtons.current = buttons;
      setZoomed({
        images: buttons.map((button) => {
          const image = button.querySelector("img");
          return {
            src: image?.getAttribute("src") ?? "",
            alt: image?.getAttribute("alt") ?? undefined,
          };
        }),
        index: Math.max(0, buttons.indexOf(trigger)),
      });
    };

    return {
      // A mention is stored as a link to `#mention-<uuid>` so it survives the
      // markdown round-trip. It is not somewhere to navigate to, so it renders
      // as a chip rather than an anchor.
      a({ href, children, ...props }) {
        if (href && userIdFromMentionHref(href)) {
          return (
            <span className="rounded bg-accent/15 px-1 py-0.5 text-[13px] font-medium text-accent">
              {children}
            </span>
          );
        }
        // A ticket mention is the same chip, but it goes somewhere — the whole
        // point of writing one is to be able to open the card. Same tab, since
        // the card it points at is a page of this app rather than somewhere
        // else, and `<Link>` would need a client boundary this renderer has no
        // other use for.
        if (href && taskIdFromMentionHref(href)) {
          return (
            <a
              href={href}
              // `!no-underline`: the prose styles that decorate ordinary links
              // sit in a layer above plain utilities, and a chip reads as a
              // chip only without the rule under it.
              className="rounded bg-accent/15 px-1 py-0.5 text-[13px] font-medium text-accent !no-underline hover:bg-accent/25"
            >
              {children}
            </a>
          );
        }
        return (
          <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
            {children}
          </a>
        );
      },
      code({ className, children, ...props }) {
        const match = /language-(\w+)/.exec(className || "");
        const codeStr = extractCodeText(children).replace(/\n$/, "");

        if (match) {
          return <CodeBlock language={match[1]} code={codeStr} />;
        }

        return (
          <code className={className} {...props}>
            {children}
          </code>
        );
      },
      // Left to react-markdown's plain <img> unless the caller asked for the
      // viewer, so nowhere else changes how its images look.
      ...(zoomableImages
        ? {
            img({ src, alt, node }) {
              if (typeof src !== "string" || !src) return null;
              // One of a set the grid gathered: a square tile, cropped to fill
              // it, so screenshots of different shapes still line up in rows.
              const isTile = node?.properties.dataGridTile === true;
              return (
                <button
                  type="button"
                  data-zoomable-image
                  aria-label={alt?.trim() ? `View image: ${alt}` : "View image"}
                  onClick={(event) => openZoom(event.currentTarget)}
                  className={`cursor-zoom-in rounded-md outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent ${
                    isTile
                      ? "block aspect-square w-full overflow-hidden border border-border"
                      : "inline-block max-w-full"
                  }`}
                >
                  {/* Capped rather than shown at whatever size it was uploaded
                      at — a screenshot is usually taller than the text around
                      it, and a thumbnail only has to be recognisable. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={src}
                    alt={alt ?? ""}
                    className={
                      isTile
                        ? "size-full object-cover"
                        : "max-h-64 max-w-full rounded-md border border-border object-contain"
                    }
                  />
                </button>
              );
            },
          }
        : {}),
    };
  }, [zoomableImages]);

  const navigateZoom = useCallback((index: number) => {
    setZoomed((current) => current && { ...current, index });
  }, []);

  const closeZoom = () => {
    const trigger = zoomed ? zoomButtons.current[zoomed.index] : undefined;
    zoomButtons.current = [];
    setZoomed(null);
    // Once the modal has torn down and moved focus on its way out.
    requestAnimationFrame(() => trigger?.focus());
  };

  if (!content.trim()) return null;

  return (
    <div
      ref={bodyRef}
      className="text-foreground leading-relaxed text-sm [&_p]:my-2 [&_ul]:my-2 [&_ul]:pl-4 [&_ul]:list-disc [&_ol]:my-2 [&_ol]:pl-4 [&_ol]:list-decimal [&_li]:my-0.5 [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_h4]:text-sm [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h1]:mt-6 [&_h1]:mb-3 [&_h2]:mt-5 [&_h2]:mb-2 [&_h3]:mt-4 [&_h4]:mt-3 [&_hr]:border-border [&_hr]:my-4 [&_a]:text-accent [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted [&_blockquote]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:my-2 [&_th]:border [&_th]:border-border [&_th]:bg-surface-secondary [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-medium [&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-1.5 [&_td]:text-xs [&_tr]:even:bg-surface/30 [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-surface-secondary [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:text-[13px] [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:before:content-none [&_:not(pre)>code]:after:content-none [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-border [&_pre]:p-3 [&_pre]:text-[13px] [&_pre]:font-mono [&_pre]:whitespace-pre [&_pre]:bg-[#1e1e1e] [&_pre]:text-[#d4d4d4]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={zoomableImages ? IMAGE_GRID_PLUGINS : undefined}
        components={components}
      >
        {content}
      </ReactMarkdown>
      <ImageLightbox
        gallery={zoomed}
        onNavigate={navigateZoom}
        onClose={closeZoom}
      />
    </div>
  );
}
