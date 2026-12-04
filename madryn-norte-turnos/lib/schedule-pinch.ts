export const MIN_SCHEDULE_ZOOM = 12;
export const MAX_SCHEDULE_ZOOM = 86;
export const clampScheduleZoom = (value: number) =>
  Math.min(MAX_SCHEDULE_ZOOM, Math.max(MIN_SCHEDULE_ZOOM, value));

type Point = { x: number; y: number };
type PinchOptions = {
  getZoom: () => number;
  setZoom: (value: number) => void;
  onStart: () => void;
  onEnd: () => void;
};
type Pinch = {
  distance: number;
  zoom: number;
  column: number;
  row: number;
  center: Point;
};

// Touch listeners must be non-passive: React's delegated touch listeners cannot
// reliably cancel Safari page zoom. All interception is scoped to this element.
export function attachSchedulePinch(
  element: HTMLElement,
  options: PinchOptions,
) {
  const view = element.ownerDocument.defaultView!;
  let pinch: Pinch | null = null;
  let consumed = false;
  let ignoreClickUntil = 0;
  let frame = 0;
  let settleFrame = 0;
  let nextZoom = options.getZoom();
  let disposed = false;
  const column = () =>
    Array.from(element.querySelectorAll<HTMLElement>(".day-column")).find(
      (node) => node.getBoundingClientRect().width > 0,
    );
  const points = (event: TouchEvent) =>
    Array.from(event.touches)
      .filter((touch) => element.contains(touch.target as Node))
      .slice(0, 2);
  const prevent = (event: Event) => {
    if (event.cancelable) event.preventDefault();
  };
  const start = (event: TouchEvent) => {
    const touches = points(event);
    if (touches.length < 2) return;
    prevent(event);
    const [a, b] = touches;
    const distance = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
    const rect = column()?.getBoundingClientRect();
    if (!rect || distance < 8) return;
    const center = {
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
    };
    pinch = {
      distance,
      zoom: options.getZoom(),
      column: (center.x - rect.left) / rect.width,
      row: (center.y - rect.top) / options.getZoom(),
      center,
    };
    if (!consumed) options.onStart();
    consumed = true;
    element.dataset.pinching = "true";
  };
  const anchor = (snapshot: Pinch) => {
    const rect = column()?.getBoundingClientRect();
    if (!rect || disposed) return;
    element.scrollLeft +=
      rect.left + snapshot.column * rect.width - snapshot.center.x;
    const delta =
      rect.top + snapshot.row * options.getZoom() - snapshot.center.y;
    if (Math.abs(delta) > 0.5)
      view.scrollBy({ top: delta, left: 0, behavior: "instant" });
  };
  const flush = () => {
    frame = 0;
    if (!pinch || disposed) return;
    const snapshot = { ...pinch, center: { ...pinch.center } };
    options.setZoom(nextZoom);
    // React commits the new cell dimensions before the next animation frame.
    if (settleFrame) view.cancelAnimationFrame(settleFrame);
    settleFrame = view.requestAnimationFrame(() => {
      settleFrame = 0;
      anchor(snapshot);
    });
  };
  const move = (event: TouchEvent) => {
    const touches = points(event);
    if (touches.length >= 2) {
      if (!pinch) start(event);
      prevent(event);
      if (!pinch) return;
      const [a, b] = touches;
      pinch.center = {
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
      };
      nextZoom =
        Math.round(
          clampScheduleZoom(
            (pinch.zoom *
              Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)) /
              pinch.distance,
          ) * 10,
        ) / 10;
      if (!frame) frame = view.requestAnimationFrame(flush);
    } else if (consumed) {
      // Do not turn the remaining finger into a scroll or reservation click.
      prevent(event);
    }
  };
  const end = (event: TouchEvent) => {
    if (!consumed) return;
    prevent(event);
    if (points(event).length >= 2) {
      start(event);
      return;
    }
    if (frame) {
      view.cancelAnimationFrame(frame);
      flush();
    }
    if (event.touches.length) return;
    pinch = null;
    consumed = false;
    delete element.dataset.pinching;
    ignoreClickUntil = Date.now() + 350;
    options.onEnd();
  };
  const click = (event: Event) => {
    if (consumed || Date.now() < ignoreClickUntil) {
      prevent(event);
      event.stopImmediatePropagation();
    }
  };
  const safariGesture = (event: Event) => prevent(event);
  const listenerOptions = { passive: false, capture: true };
  element.addEventListener("touchstart", start, listenerOptions);
  element.addEventListener("touchmove", move, listenerOptions);
  element.addEventListener("touchend", end, listenerOptions);
  element.addEventListener("touchcancel", end, listenerOptions);
  element.addEventListener("gesturestart", safariGesture, listenerOptions);
  element.addEventListener("gesturechange", safariGesture, listenerOptions);
  element.addEventListener("click", click, listenerOptions);
  return () => {
    disposed = true;
    if (frame) view.cancelAnimationFrame(frame);
    if (settleFrame) view.cancelAnimationFrame(settleFrame);
    element.removeEventListener("touchstart", start, listenerOptions);
    element.removeEventListener("touchmove", move, listenerOptions);
    element.removeEventListener("touchend", end, listenerOptions);
    element.removeEventListener("touchcancel", end, listenerOptions);
    element.removeEventListener("gesturestart", safariGesture, listenerOptions);
    element.removeEventListener(
      "gesturechange",
      safariGesture,
      listenerOptions,
    );
    element.removeEventListener("click", click, listenerOptions);
    delete element.dataset.pinching;
    if (consumed) options.onEnd();
  };
}
