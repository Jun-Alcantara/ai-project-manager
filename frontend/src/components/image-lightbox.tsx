"use client";

import { Modal } from "@heroui/react";
import {
  ArrowTopRightOnSquareIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
} from "@heroicons/react/24/outline";
import { useEffect } from "react";

export interface LightboxImage {
  src: string;
  alt?: string;
}

/**
 * The images the viewer can step through, and the one on screen. Opened from
 * a comment, that is every image in the comment — a set of screenshots is
 * read one after another, and closing the viewer to find the next thumbnail
 * loses your place.
 */
export interface LightboxGallery {
  images: LightboxImage[];
  index: number;
}

/**
 * Full-size view of one image, over whatever opened it, with a way to the
 * images either side of it when it came from a set.
 *
 * Built on the same HeroUI modal the rest of the app uses, which is what lets
 * it open from inside the task card without fighting it: React Aria keeps a
 * stack of open overlays and only the topmost one answers Escape or a click
 * outside, so dismissing the lightbox leaves the card behind it open.
 *
 * The dialog itself is transparent and hugs the image — a chrome-less frame is
 * the point of a lightbox — so the only furniture is the close button and a
 * caption strip. Sized against `--modal-vw` rather than raw `vw` so the image
 * stays centred in what is left of the viewport when the chat panel is docked.
 */
export function ImageLightbox({
  gallery,
  onNavigate,
  onClose,
}: {
  gallery: LightboxGallery | null;
  onNavigate: (index: number) => void;
  onClose: () => void;
}) {
  const image = gallery ? gallery.images[gallery.index] : null;
  const count = gallery?.images.length ?? 0;
  const index = gallery?.index ?? 0;
  // Round from either end rather than stopping there. A button disabled at
  // the end of the set would drop the focus it was holding, and a keyboard
  // reader with it.
  const previous = (index - 1 + count) % count;
  const next = (index + 1) % count;

  // On the window rather than the dialog: focus starts on the close button and
  // moves with the reader, and the arrows should work wherever it has got to.
  // Only the topmost overlay is open while this is, so nothing under it is
  // listening for the same keys.
  useEffect(() => {
    if (count < 2) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // A held modifier makes it the browser's shortcut — Alt+Left is Back.
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onNavigate(previous);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onNavigate(next);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [count, previous, next, onNavigate]);

  return (
    <Modal.Backdrop
      isOpen={!!image}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      variant="blur"
    >
      <Modal.Container placement="center">
        <Modal.Dialog
          aria-label={image?.alt?.trim() || "Image preview"}
          className="!w-fit !max-w-none !bg-transparent !p-0 !shadow-none"
        >
          {/* Inside the frame rather than hanging off its corner: the dialog
              clips its own overflow, which would cut a button placed outside. */}
          <Modal.CloseTrigger className="!top-2 !right-2 z-10 bg-surface/90 shadow-overlay backdrop-blur-sm" />
          {image && (
            <figure className="flex flex-col items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                // Keyed so stepping to the next image swaps the element rather
                // than leaving the last one on screen while the new one loads.
                key={image.src}
                src={image.src}
                alt={image.alt ?? ""}
                className="max-h-[80vh] max-w-[calc(var(--modal-vw)*0.9)] rounded-lg object-contain shadow-overlay"
              />
              {/* On its own plate rather than straight on the backdrop: the
                  strip sits over whatever the image and the dimmed page happen
                  to be, and muted text on either alone is a coin toss. */}
              <figcaption className="flex max-w-full items-center gap-2 rounded-full bg-surface/90 px-3 py-1 text-[11px] text-muted">
                {count > 1 && (
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label="Previous image"
                      onClick={() => onNavigate(previous)}
                      className="rounded-full p-0.5 transition-colors hover:text-foreground"
                    >
                      <ChevronLeftIcon aria-hidden="true" className="size-3.5" />
                    </button>
                    <span aria-live="polite" className="tabular-nums">
                      {index + 1} of {count}
                    </span>
                    <button
                      type="button"
                      aria-label="Next image"
                      onClick={() => onNavigate(next)}
                      className="rounded-full p-0.5 transition-colors hover:text-foreground"
                    >
                      <ChevronRightIcon aria-hidden="true" className="size-3.5" />
                    </button>
                  </span>
                )}
                {image.alt?.trim() && (
                  <span className="truncate">{image.alt}</span>
                )}
                <a
                  href={image.src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-accent hover:underline"
                >
                  <ArrowTopRightOnSquareIcon
                    aria-hidden="true"
                    className="size-3"
                  />
                  Open original
                </a>
              </figcaption>
            </figure>
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
