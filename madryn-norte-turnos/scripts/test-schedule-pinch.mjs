import assert from "node:assert/strict";
import { attachSchedulePinch } from "../lib/schedule-pinch.ts";

class FakeView {
  frames = new Map();
  next = 1;
  pageY = 0;
  requestAnimationFrame = (callback) => {
    const id = this.next++;
    this.frames.set(id, callback);
    return id;
  };
  cancelAnimationFrame = (id) => this.frames.delete(id);
  scrollBy = ({ top }) => {
    this.pageY += top;
  };
  frame() {
    const current = [...this.frames.values()];
    this.frames.clear();
    for (const callback of current) callback();
  }
}
class Calendar extends EventTarget {
  dataset = {};
  scrollLeft = 0;
  constructor(view, zoom) {
    super();
    this.ownerDocument = { defaultView: view };
    this.rect = () => ({
      left: 44 - this.scrollLeft,
      top: 100 - view.pageY,
      width: zoom() * 3,
    });
  }
  contains(node) {
    return node === this;
  }
  querySelectorAll() {
    return [{ getBoundingClientRect: this.rect }];
  }
}
const view = new FakeView();
let zoom = 42,
  starts = 0,
  ends = 0;
const calendar = new Calendar(view, () => zoom);
const outside = new EventTarget();
const cleanup = attachSchedulePinch(calendar, {
  getZoom: () => zoom,
  setZoom: (value) => {
    zoom = value;
  },
  onStart: () => starts++,
  onEnd: () => ends++,
});
const finger = (x, y = 400, target = calendar) => ({
  clientX: x,
  clientY: y,
  target,
});
const event = (type, touches, target = calendar) => {
  const value = new Event(type, { cancelable: true });
  Object.defineProperty(value, "touches", { value: touches });
  target.dispatchEvent(value);
  return value;
};
// One finger remains native scrolling; no accidental zoom or preventDefault.
assert.equal(event("touchstart", [finger(100)]).defaultPrevented, false);
assert.equal(event("touchmove", [finger(120, 420)]).defaultPrevented, false);
assert.equal(zoom, 42);
assert.equal(starts, 0);
// Two fingers scale the calendar, and keep the content under their midpoint.
assert.equal(
  event("touchstart", [finger(100), finger(300)]).defaultPrevented,
  true,
);
assert.equal(starts, 1);
assert.equal(calendar.dataset.pinching, "true");
event("touchmove", [finger(50), finger(350)]);
assert.equal(zoom, 42, "Rendering is batched into one animation frame");
view.frame();
assert.equal(zoom, 63);
view.frame();
assert.ok(
  Math.abs(
    calendar.rect().left + ((200 - 44) / 126) * calendar.rect().width - 200,
  ) < 0.001,
);
assert.ok(Math.abs(view.pageY - 150) < 0.001);
// Leaving one finger must not become a scroll, a drag or a click.
assert.equal(event("touchend", [finger(350)]).defaultPrevented, true);
assert.equal(event("touchmove", [finger(351)]).defaultPrevented, true);
assert.equal(ends, 0);
assert.equal(event("click", []).defaultPrevented, true);
event("touchend", []);
assert.equal(ends, 1);
assert.equal(calendar.dataset.pinching, undefined);
assert.equal(event("click", []).defaultPrevented, true);
// Pinch closed and open, including a final move immediately before touchend.
event("touchstart", [finger(100), finger(300)]);
event("touchmove", [finger(199), finger(201)]);
event("touchend", []);
assert.equal(zoom, 12);
view.frame();
event("touchstart", [finger(190), finger(210)]);
event("touchmove", [finger(0), finger(1000)]);
view.frame();
view.frame();
assert.equal(zoom, 86);
event("touchend", []);
// Native Safari gesture zoom is canceled only on the schedule.
assert.equal(event("gesturestart", []).defaultPrevented, true);
assert.equal(event("gesturechange", []).defaultPrevented, true);
assert.equal(event("gesturestart", [], outside).defaultPrevented, false);
// Removing the view leaves no active listeners or animation frames.
cleanup();
assert.equal(view.frames.size, 0);
assert.equal(
  event("touchstart", [finger(0), finger(200)]).defaultPrevented,
  false,
);
assert.equal(event("gesturechange", []).defaultPrevented, false);
console.log(
  "PASS: local pinch, smooth midpoint anchoring, zoom limits, one-finger scrolling, Safari page-zoom prevention, click/drag suppression and cleanup.",
);
