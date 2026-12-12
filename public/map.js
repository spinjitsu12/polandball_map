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

const colors = {
  Africa: "#f4ce92",
  Asia: "#c7b4ef",
  Europe: "#f4b8c7",
  "North America": "#a7d6c1",
  Oceania: "#f7b6a3",
  "South America": "#acccd9"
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
      const path = element("path", { d: country.path, class: "country-path", "data-country": country.id, style: `--land:${colors[country.region] ?? "#d2dfeb"}` });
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
  let frame = null;
  let motion;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const pointers = new Map();
  const resetView = () => bounds ? framed(bounds, world[2] / world[3]) : world;
  let view = resetView();

  const viewScale = () => Math.min(width / view[2], height / view[3]);

  function drawView(now = performance.now()) {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    if (motion) {
      const progress = reducedMotion.matches ? 1 : clamp((now - motion.start) / 205, 0, 1);
      const ease = 1 - (1 - progress) ** 3;
      view = motion.target.map((value, index) => motion.from[index] + (value - motion.from[index]) * ease);
      if (progress < 1) schedule();
      else motion = null;
    }
    svg.setAttribute("viewBox", view.join(" "));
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

  function moveView(next, animate = false) {
    const [left, top, width, height] = next;
    const [worldLeft, worldTop, worldWidth, worldHeight] = world;
    const x = width >= worldWidth ? worldLeft + (worldWidth - width) / 2 : clamp(left, worldLeft, worldLeft + worldWidth - width);
    const y = height >= worldHeight ? worldTop + (worldHeight - height) / 2 : clamp(top, worldTop, worldTop + worldHeight - height);
    const target = [x, y, width, height];
    if (animate && !reducedMotion.matches) motion = { from: view, target, start: performance.now() };
    else {
      motion = null;
      view = target;
    }
    schedule();
  }

  function zoom(factor, anchor, animate = true) {
    const [left, top, previousWidth, height] = animate && motion ? motion.target : view;
    const width = clamp(previousWidth * factor, 4, world[2] * 1.22);
    if (width === previousWidth) return;
    let { x, y } = anchor ?? { x: left + previousWidth / 2, y: top + height / 2 };
    // A wheel event in the letterbox should zoom the map, not the surrounding margin.
    if (anchor && (x < view[0] || x > view[0] + view[2] || y < view[1] || y > view[1] + view[3])) {
      x = left + previousWidth / 2;
      y = top + height / 2;
    }
    const scale = width / previousWidth;
    moveView([x + (left - x) * scale, y + (top - y) * scale, width, height * scale], animate);
  }

  function toMap(x, y) {
    const box = svg.getBoundingClientRect();
    const scale = viewScale();
    return {
      x: view[0] + (x - box.left - (width - view[2] * scale) / 2) / scale,
      y: view[1] + (y - box.top - (height - view[3] * scale) / 2) / scale
    };
  }

  function hitTest(pointerX, pointerY) {
    if (frame !== null) drawView();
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
    if (event.button !== 0) return;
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
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const previousDistance = Math.hypot(before[0] - other[0], before[1] - other[1]);
      const distance = Math.hypot(now[0] - other[0], now[1] - other[1]);
      if (distance && previousDistance) {
        const center = toMap((now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
        zoom(previousDistance / distance, center, false);
      }
      return;
    }
    const wasMoved = moved;
    moved ||= Math.hypot(now[0] - down[0], now[1] - down[1]) > 5;
    if (!moved) return;
    const [lastX, lastY] = wasMoved ? before : down;
    const scale = viewScale();
    moveView([view[0] + (lastX - now[0]) / scale, view[1] + (lastY - now[1]) / scale, view[2], view[3]]);
  });
  svg.addEventListener("pointerup", event => {
    if (!pointers.delete(event.pointerId)) return;
    if (!moved) choose(event.clientX, event.clientY);
  });
  svg.addEventListener("pointercancel", event => pointers.delete(event.pointerId));
  svg.addEventListener("lostpointercapture", event => pointers.delete(event.pointerId));

  svg.addEventListener("wheel", event => {
    event.preventDefault();
    const point = toMap(event.clientX, event.clientY);
    if (event.deltaY) zoom(event.deltaY < 0 ? .83 : 1 / .83, point);
  }, { passive: false });

  host.addEventListener("keydown", event => {
    if (event.target !== host) return;
    const steps = {
      ArrowLeft: [-.12, 0], ArrowRight: [.12, 0],
      ArrowUp: [0, -.12], ArrowDown: [0, .12]
    };
    if (event.key === "+" || event.key === "=") zoom(.72);
    else if (event.key === "-") zoom(1.38);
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
      else zoom(button.dataset.zoom === "in" ? .8 : 1.25);
    });
  }

  const observer = new ResizeObserver(([entry]) => {
    width = entry.contentRect.width || width;
    height = entry.contentRect.height || height;
    schedule();
  });
  observer.observe(host);
  drawView();
  return {
    destroy() {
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
