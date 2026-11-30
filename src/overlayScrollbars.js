/**
 * Overlay scrollbars for Chromium/Electron.
 *
 * Chromium always reserves layout space for native scrollbars. Firefox can use
 * overlay scrollbars instead, so this module hides the native scrollbar in
 * Chromium and draws a lightweight scrollbar on top of the scroll container.
 */

const TARGET_SELECTOR = [
  ".sidebar-section",
  ".observations-list-container",
  ".settings-popup-body",
  ".external-popup-body",
  ".audio-popup-body",
  ".debug-popup-body",
  ".preset-editor-body",
  ".update-popup-body",
  ".onboarding-popup-body",
  ".map-unavailable-content",
].join(",");

const SCROLLBAR_WIDTH = 6;
const TRACK_INSET = 2;
const MIN_THUMB_HEIGHT = 24;

const scrollbars = new Set();
let initialized = false;

function _isChromium() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /Chrome|Chromium|Edg\//.test(ua) && !/Firefox\//.test(ua);
}

class OverlayScrollbar {
  constructor(target) {
    this.target = target;
    this.parent = target.parentElement;
    if (!this.parent) return;

    if (getComputedStyle(this.parent).position === "static") {
      this.parent.style.position = "relative";
    }
    this.parent.classList.add("overlay-scrollbar-parent");

    this.track = document.createElement("div");
    this.track.className = "overlay-scrollbar-track";
    this.track.setAttribute("aria-hidden", "true");

    this.thumb = document.createElement("div");
    this.thumb.className = "overlay-scrollbar-thumb";
    this.track.appendChild(this.thumb);
    this.parent.appendChild(this.track);

    target.classList.add("overlay-scroll-target");

    this.dragging = false;
    this.dragStartY = 0;
    this.dragStartScrollTop = 0;
    this.frame = 0;

    this._scheduleUpdate = () => {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this._update();
      });
    };

    target.addEventListener("scroll", this._scheduleUpdate, { passive: true });

    this.thumb.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      this.dragging = true;
      this.dragStartY = event.clientY;
      this.dragStartScrollTop = target.scrollTop;
      this.thumb.classList.add("dragging");
      this.thumb.setPointerCapture(event.pointerId);
    });

    this.thumb.addEventListener("pointermove", (event) => {
      if (!this.dragging) return;

      const trackHeight = this.track.clientHeight;
      const thumbHeight = this.thumb.offsetHeight;
      const maxThumbTop = trackHeight - thumbHeight;
      const maxScrollTop = target.scrollHeight - target.clientHeight;
      if (maxThumbTop <= 0 || maxScrollTop <= 0) return;

      const delta = event.clientY - this.dragStartY;
      target.scrollTop = this.dragStartScrollTop + (delta / maxThumbTop) * maxScrollTop;
    });

    const endDrag = (event) => {
      if (!this.dragging) return;
      this.dragging = false;
      this.thumb.classList.remove("dragging");
      if (this.thumb.hasPointerCapture(event.pointerId)) {
        this.thumb.releasePointerCapture(event.pointerId);
      }
    };

    this.thumb.addEventListener("pointerup", endDrag);
    this.thumb.addEventListener("pointercancel", endDrag);

    this.resizeObserver = new ResizeObserver(this._scheduleUpdate);
    this.resizeObserver.observe(target);
    this.resizeObserver.observe(this.parent);

    this.mutationObserver = new MutationObserver(this._scheduleUpdate);
    this.mutationObserver.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    this._scheduleUpdate();
  }

  _update() {
    const target = this.target;
    const parent = this.parent;

    const parentRect = parent.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const canScroll = target.scrollHeight > target.clientHeight + 1;
    const visible =
      canScroll &&
      targetRect.width > 0 &&
      targetRect.height > 0 &&
      parentRect.width > 0 &&
      parentRect.height > 0;

    this.track.classList.toggle("visible", visible);
    if (!visible) return;

    const trackTop =
      targetRect.top - parentRect.top - parent.clientTop + TRACK_INSET;
    const trackLeft =
      targetRect.right -
      parentRect.left -
      parent.clientLeft -
      SCROLLBAR_WIDTH -
      TRACK_INSET;
    const trackHeight = Math.max(0, target.clientHeight - TRACK_INSET * 2);

    this.track.style.top = `${trackTop}px`;
    this.track.style.left = `${trackLeft}px`;
    this.track.style.height = `${trackHeight}px`;

    const maxScrollTop = target.scrollHeight - target.clientHeight;
    const thumbHeight = Math.min(
      trackHeight,
      Math.max(
        MIN_THUMB_HEIGHT,
        (target.clientHeight / target.scrollHeight) * trackHeight,
      ),
    );
    const maxThumbTop = Math.max(0, trackHeight - thumbHeight);
    const thumbTop =
      maxScrollTop > 0 ? (target.scrollTop / maxScrollTop) * maxThumbTop : 0;

    this.thumb.style.height = `${thumbHeight}px`;
    this.thumb.style.transform = `translateY(${thumbTop}px)`;
  }
}

/**
 * Initializes overlay scrollbars for the app's scrollable views.
 * No-op outside Chromium, where native overlay scrollbars are already used.
 */
export function initOverlayScrollbars() {
  if (initialized || !_isChromium()) return;
  initialized = true;

  document.documentElement.classList.add("overlay-scrollbars");

  for (const target of document.querySelectorAll(TARGET_SELECTOR)) {
    if (target.classList.contains("overlay-scroll-target")) continue;
    const scrollbar = new OverlayScrollbar(target);
    if (scrollbar.track) scrollbars.add(scrollbar);
  }

  window.addEventListener(
    "resize",
    () => {
      for (const scrollbar of scrollbars) scrollbar._scheduleUpdate();
    },
    { passive: true },
  );
}
