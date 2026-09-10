"use client";

import { Modal } from "@heroui/react";
import { ArrowTopRightOnSquareIcon } from "@heroicons/react/24/outline";

export interface LightboxImage {
  src: string;
  alt?: string;
}

/**
 * Full-size view of one image, over whatever opened it.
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
  image,
  onClose,
}: {
  image: LightboxImage | null;
  onClose: () => void;
}) {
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
                src={image.src}
                alt={image.alt ?? ""}
                className="max-h-[80vh] max-w-[calc(var(--modal-vw)*0.9)] rounded-lg object-contain shadow-overlay"
              />
              {/* On its own plate rather than straight on the backdrop: the
                  strip sits over whatever the image and the dimmed page happen
                  to be, and muted text on either alone is a coin toss. */}
              <figcaption className="flex max-w-full items-center gap-2 rounded-full bg-surface/90 px-3 py-1 text-[11px] text-muted">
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
