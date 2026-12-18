import { listenToTrackpad } from "./trackpad.js?v=0.10.0";

const svgNS = "http://www.w3.org/2000/svg";

function element(name, attrs = {}) {
  const node = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function framed(bounds, aspect, padding = 1.18) {
  const [left, top, right, bottom] = bounds;
  const width = Math.max((right - left) * padding, (bottom - top) * aspect * padding, 6);
  const height = width / aspect;
  return [(left + right - width) / 2, (top + bottom - height) / 2, width, height];
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const zoomStep = 1.25;

const colors = {
  Africa: ["#d9c49b", "#c8b186"],
  Asia: ["#c2b9d2", "#ada4c5"],
  Europe: ["#ddb3b2", "#cba1a4"],
  "North America": ["#aec8ad", "#97b59f"],
  "South America": ["#dfbe9f", "#cbaa8b"],
  Oceania: ["#a5c8c5", "#8ab3b4"]
};

export function mountMap(host, source, { bounds, onSelect }) {
  const world = source.viewBox;
  const svg = element("svg", { class: "map-svg", "aria-hidden": "true" });
  const context = element("g", { class: "map-context" });
  const countries = element("g");
  const markers = element("g");
  const markersById = new Map();
  const pathsById = new Map();
  const entries = new Map(source.countries.map(country => [country.id, country]));
  if (Array.isArray(source.context)) {
    for (const entry of source.context) {
      if (entry.path) context.append(element("path", { d: entry.path }));
    }
  }
  for (const country of source.countries) {
    if (country.path) {
      const [light, dark] = colors[country.region] ?? ["#c9d1b9", "#aab8a9"];
      const path = element("path", { d: country.path, class: "country-path", "data-country": country.id, style: `--land:${light};--land-dark:${dark}` });
      pathsById.set(country.id, path);
      countries.append(path);
    }
    if (country.marker || !country.path) {
      const [x, y] = country.anchor;
      const dot = element("circle", { cx: x, cy: y, class: "country-marker", "data-country": country.id });
      markersById.set(country.id, { node: dot, anchor: country.anchor, always: !!country.marker || !country.path });
      markers.append(dot);
    }
  }
  svg.append(context, countries, markers);
  host.prepend(svg);

  let width = host.clientWidth || 800;
  let height = host.clientHeight || 400;
  let lastScale;
  let lastViewBox;
  let viewport;
  let frame = null;
  let motion;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const pointers = new Map();
  const resetView = () => bounds ? framed(bounds, world[2] / world[3]) : world;
  let view = resetView();

  const viewScale = () => Math.min(width / view[2], height / view[3]);

  function drawView(now = performance.now()) {
    frame = null;
    viewport = undefined;
    if (motion) {
      const progress = reducedMotion.matches ? 1 : clamp((now - motion.start) / 205, 0, 1);
      const ease = 1 - (1 - progress) ** 3;
      view = motion.target.map((value, index) => motion.from[index] + (value - motion.from[index]) * ease);
      if (progress < 1) schedule();
      else motion = null;
    }
    const viewBox = view.join(" ");
    if (lastViewBox !== viewBox) {
      svg.setAttribute("viewBox", viewBox);
      lastViewBox = viewBox;
    }
    const scale = viewScale();
    if (scale !== lastScale) {
      for (const { node, always } of markersById.values()) {
        node.setAttribute("r", (always ? 3.1 : 4.3) / scale);
      }
      lastScale = scale;
    }
  }

  function schedule() {
    if (frame === null) frame = requestAnimationFrame(drawView);
  }

  function zoomViewport() {
    if (!viewport) {
      viewport = svg.getBoundingClientRect();
      schedule();
    }
    return viewport;
  }

  function invalidateViewport() {
    viewport = undefined;
  }

  function moveView(next, animate = false) {
    const [left, top, width, height] = next;
    const [worldLeft, worldTop, worldWidth, worldHeight] = world;
    const x = width >= worldWidth ? worldLeft + (worldWidth - width) / 2 : clamp(left, worldLeft, worldLeft + worldWidth - width);
    const y = height >= worldHeight ? worldTop + (worldHeight - height) / 2 : clamp(top, worldTop, worldTop + worldHeight - height);
    const target = [x, y, width, height];
    if (!motion && target.every((value, index) => value === view[index])) return;
    if (animate && !reducedMotion.matches) motion = { from: view, target, start: performance.now() };
    else {
      motion = null;
      view = target;
    }
    schedule();
  }

  function zoom(factor) {
    const [left, top, previousWidth, height] = motion?.target ?? view;
    const width = clamp(previousWidth * factor, 4, world[2] * 1.22);
    if (width === previousWidth) return;
    const nextHeight = height * width / previousWidth;
    moveView([left + (previousWidth - width) / 2, top + (height - nextHeight) / 2, width, nextHeight], true);
  }

  function pan(dx, dy) {
    const scale = viewScale();
    moveView([view[0] + dx / scale, view[1] + dy / scale, view[2], view[3]]);
  }

  function zoomAt(ratio, [fromX, fromY], [toX, toY] = [fromX, fromY]) {
    const [left, top, previousWidth, previousHeight] = view;
    const nextWidth = clamp(previousWidth * ratio, 4, world[2] * 1.22);
    const factor = nextWidth / previousWidth;
    const scale = viewScale();
    const box = zoomViewport();
    const insetX = box.left + (width - previousWidth * scale) / 2;
    const insetY = box.top + (height - previousHeight * scale) / 2;
    const x = (fromX - insetX) / scale;
    const y = (fromY - insetY) / scale;
    const nextX = (toX - insetX) / scale;
    const nextY = (toY - insetY) / scale;
    moveView([left + x - nextX * factor, top + y - nextY * factor, nextWidth, previousHeight * factor]);
  }

  function pinch(before, now, other) {
    const previousSpan = Math.hypot(before[0] - other[0], before[1] - other[1]);
    const span = Math.hypot(now[0] - other[0], now[1] - other[1]);
    if (previousSpan && span) {
      zoomAt(previousSpan / span, [(before[0] + other[0]) / 2, (before[1] + other[1]) / 2],
        [(now[0] + other[0]) / 2, (now[1] + other[1]) / 2]);
    }
  }

  function hitTest(pointerX, pointerY) {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      drawView();
    }
    const hit = document.elementsFromPoint(pointerX, pointerY)
      .find(node => svg.contains(node) && node.hasAttribute("data-country"));
    const hitId = hit?.dataset.country ?? null;
    const matrix = svg.getScreenCTM();
    if (!matrix) return null;
    const point = svg.createSVGPoint();
    function distanceTo([x, y]) {
      point.x = x;
      point.y = y;
      const rendered = point.matrixTransform(matrix);
      return Math.hypot(rendered.x - pointerX, rendered.y - pointerY);
    }

    let id = hitId;
    const marker = hit?.tagName === "circle" && markersById.get(hitId);
    let distance = marker ? distanceTo(marker.anchor) : hitId ? 4.5 : 10;
    for (const [candidate, { anchor, always }] of markersById) {
      if (!always) continue;
      const next = distanceTo(anchor);
      if (next < distance) {
        distance = next;
        id = candidate;
      }
    }
    return id;
  }

  function choose(x, y) {
    const id = hitTest(x, y);
    if (id) onSelect(id);
  }

  let moved = false;
  let down;
  svg.addEventListener("pointerdown", event => {
    if (event.button !== 0 || pointers.size === 2) return;
    if (pointers.size === 0) {
      motion = null;
      down = [event.clientX, event.clientY];
      moved = false;
    }
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    if (pointers.size > 1) moved = true;
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener("pointermove", event => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const now = [event.clientX, event.clientY];
    pointers.set(event.pointerId, now);
    if (event.pointerType === "touch" && pointers.size === 2) {
      const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)[1];
      pinch(before, now, other);
      return;
    }
    const wasMoved = moved;
    moved ||= Math.hypot(now[0] - down[0], now[1] - down[1]) > 5;
    if (!moved) return;
    const [lastX, lastY] = wasMoved ? before : down;
    pan((lastX - now[0]) / pointers.size, (lastY - now[1]) / pointers.size);
  });
  svg.addEventListener("pointerup", event => {
    if (!pointers.delete(event.pointerId)) return;
    if (!moved) choose(event.clientX, event.clientY);
  });
  svg.addEventListener("pointercancel", event => pointers.delete(event.pointerId));
  svg.addEventListener("lostpointercapture", event => pointers.delete(event.pointerId));

  listenToTrackpad(svg, {
    signal: events.signal,
    canMove: () => !pointers.size,
    pan,
    zoom(factor, x, y) { zoomAt(1 / factor, [x, y]); }
  });

  host.addEventListener("keydown", event => {
    if (event.target !== host) return;
    const steps = {
      ArrowLeft: [-.12, 0], ArrowRight: [.12, 0],
      ArrowUp: [0, -.12], ArrowDown: [0, .12]
    };
    if (event.key === "+" || event.key === "=") zoom(1 / zoomStep);
    else if (event.key === "-") zoom(zoomStep);
    else if (event.key === "0") moveView(resetView(), true);
    else if (event.key === "Enter" || event.key === " ") {
      const box = svg.getBoundingClientRect();
      choose(box.left + box.width / 2, box.top + box.height / 2);
    }
    else if (event.key in steps) {
      const [x, y] = steps[event.key];
      moveView([view[0] + x * view[2], view[1] + y * view[3], view[2], view[3]]);
    } else return;
    event.preventDefault();
  });

  for (const button of host.querySelectorAll("[data-zoom]")) {
    button.addEventListener("click", () => {
      if (button.dataset.zoom === "reset") moveView(resetView(), true);
      else zoom(button.dataset.zoom === "in" ? 1 / zoomStep : zoomStep);
    });
  }

  window.addEventListener("scroll", invalidateViewport, { capture: true, passive: true, signal: events.signal });
  const observer = new ResizeObserver(([entry]) => {
    invalidateViewport();
    width = entry.contentRect.width || width;
    height = entry.contentRect.height || height;
    schedule();
  });
  observer.observe(host);
  drawView();
  return {
    destroy() {
      events.abort();
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    },
    focus(countryId, detail = false) {
      const country = entries.get(countryId);
      if (!country) return;
      const [x, y] = country.anchor;
      if (!detail && source.regionBounds?.[country.region]) {
        moveView(framed(source.regionBounds[country.region], world[2] / world[3]));
      } else {
        const span = country.marker ? 5 : 28;
        moveView(framed([x - span, y - span, x + span, y + span], world[2] / world[3]));
      }
    },
    locate(countryId) {
      for (const [id, path] of pathsById) path.classList.toggle("located", countryId === id);
      for (const [id, { node }] of markersById) node.classList.toggle("located", countryId === id);
    }
  };
}
