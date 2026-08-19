"use client";

import { useEffect, useRef } from "react";
import { streamUrl } from "@/lib/api";

/**
 * Subscribes to one of the backend's server-sent-event streams and hands every
 * message to `onEvent`.
 *
 * `EventSource` reconnects on its own after a drop, so there is no retry logic
 * here. `onSubscribed` fires each time the subscription goes live, with
 * `isReconnect` telling the two cases apart: a reconnect means events may have
 * been missed while the stream was down, and a first connect is the natural
 * moment to load whatever the stream will keep current from then on.
 *
 * Pass a null `path` to stay disconnected (no session yet, nothing open).
 */
export function useEventStream<T>(
  path: string | null,
  onEvent: (event: T) => void,
  onSubscribed?: (isReconnect: boolean) => void,
) {
  // Kept in refs so a caller passing inline callbacks doesn't tear the stream
  // down and rebuild it on every render.
  const onEventRef = useRef(onEvent);
  const onSubscribedRef = useRef(onSubscribed);

  // No dependency list: these have to track every render, and writing a ref
  // during render is what React tells you not to do.
  useEffect(() => {
    onEventRef.current = onEvent;
    onSubscribedRef.current = onSubscribed;
  });

  useEffect(() => {
    if (!path) return;
    const url = streamUrl(path);
    if (!url) return;

    const source = new EventSource(url);
    let hasConnected = false;

    // The server sends this the moment a subscription is live. A second one
    // means EventSource reconnected and there is a gap to make up.
    source.addEventListener("ready", () => {
      onSubscribedRef.current?.(hasConnected);
      hasConnected = true;
    });

    source.onmessage = (message) => {
      try {
        onEventRef.current(JSON.parse(message.data) as T);
      } catch {
        // A malformed frame is not worth taking the stream down over.
      }
    };

    return () => source.close();
  }, [path]);
}
