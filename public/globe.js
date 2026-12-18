import "./vendor/d3-array.min.js";
import "./vendor/d3-geo.min.js";
import { earthRadiusKm, projectAtlas, unprojectAtlas } from "./distance.js?v=0.9.0";
import { listenToTrackpad } from "./trackpad.js?v=0.9.0";

const d3 = globalThis.d3;
const sphere = { type: "Sphere" };
const grid = d3.geoGraticule().step([20, 20])();
const caches = new WeakMap();
const flagImages = new Map();
const flagPalettes = new Map();
const orbitCentres = {
  Africa: [22, 4],
  Asia: [85, 29],
  Europe: [20, 50],
  "North America": [-98, 35],
  "South America": [-61, -17],
  Oceania: [158, -19]
};

const palettes = {
  light: {
    water: ["#b8f1f2", "#83cede", "#5fa5ca"], grid: "#337f9e65", border: "#24344d",
    context: "#b9c6a8", daylight: "#fff7cd44", shade: "#1d4b741e",
    land: ["#e9ca91", "#d0badf", "#edb4b3", "#a9d3aa", "#f2c0a0", "#9dcacf"]
  },
  dark: {
    water: ["#8bc9dc", "#608fb5", "#465b94"], grid: "#ddcdf35a", border: "#18152e",
    context: "#88919b", daylight: "#f6d2d92f", shade: "#30186233",
    land: ["#c8ad82", "#ad9ac8", "#c99ba7", "#90b59d", "#d1aa96", "#86aebf"]
  }
};

const desktopPalettes = {
  light: {
    water: ["#d6ebd8", "#a0cec6", "#679faf", "#346884"], grid: "#326c8254", border: "#294851",
    coast: "#eaf0ce99", context: "#cbd2b8", halo: "#98cbd759", rim: "#173d55", sun: "#fff2c8df",
    daylight: "#fff5c945", shade: "#16324d5c",
    land: ["#e9c784", "#c5b9d7", "#e9ac9a", "#a8caaa", "#e8b490", "#8ebdb9"]
  },
  dark: {
    water: ["#b4dcd5", "#77b1bd", "#4a7c9e", "#2b4e75"], grid: "#bfd7ea44", border: "#26374d",
    coast: "#eedcb47a", context: "#b2b9ac", halo: "#87b5f863", rim: "#142943", sun: "#ffe4a8d6",
    daylight: "#ffe9ba38", shade: "#18264d6b",
    land: ["#dcbb7e", "#b6a9d0", "#dea593", "#99bd9e", "#d8ad92", "#83afb8"]
  }
};

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const longitude = value => ((value + 180) % 360 + 360) % 360 - 180;
const minZoom = .78;
const maxZoom = 12;
const zoomDuration = 205;
const zoomStep = 1.25;
const aimDwellDelay = 400;
const aimZoomRate = .00036;
const aimReturnDuration = 280;
const aimDriftLimit = 500 / earthRadiusKm;
const turnSettleDelay = 180;
const paintReuseThreshold = 80;
const motionPixelBudget = 1_400_000;
const viewportPadding = 12;
const neighboringFlagGap = .065;
const flagBoundsAxes = [
  [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, -1, 0],
  [1, 0, 1], [1, 0, -1], [0, 1, 1], [0, 1, -1],
  [1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1]
];
const radians = Math.PI / 180;
const eased = fraction => 1 - (1 - fraction) ** 3;
let paperGrain;

function atlasPaper() {
  if (paperGrain) return paperGrain;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const context = canvas.getContext("2d");
  const grain = context.createImageData(canvas.width, canvas.height);
  let seed = 57325;
  for (let offset = 0; offset < grain.data.length; offset += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const tone = seed & 0x10000 ? 255 : 23;
    grain.data[offset] = grain.data[offset + 1] = grain.data[offset + 2] = tone;
    grain.data[offset + 3] = (seed >>> 24) % 17;
  }
  context.putImageData(grain, 0, 0);
  paperGrain = canvas;
  return canvas;
}

function sampleFlagColors(image) {
  if (!image.complete || !image.naturalWidth) return undefined;
  if (new URL(image.currentSrc || image.src).origin !== location.origin) return undefined;
  try {
    const sample = document.createElement("canvas");
    sample.width = 28;
    sample.height = 20;
    const context = sample.getContext("2d", { willReadFrequently: true });
    if (!context) return undefined;
    context.drawImage(image, 0, 0, sample.width, sample.height);
    const { data } = context.getImageData(0, 0, sample.width, sample.height);
    const buckets = new Map();
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset + 3] < 220) continue;
      const [red, green, blue] = data.subarray(offset, offset + 3);
      const key = (red >> 5) * 64 + (green >> 5) * 8 + (blue >> 5);
      const bucket = buckets.get(key) ?? { count: 0, red: 0, green: 0, blue: 0 };
      bucket.count++;
      bucket.red += red;
      bucket.green += green;
      bucket.blue += blue;
      buckets.set(key, bucket);
    }
    const colors = [];
    for (const { count, red, green, blue } of [...buckets.values()].sort((a, b) => b.count - a.count)) {
      if (count < 8 && colors.length) break;
      const color = [red, green, blue].map(value => Math.round(value / count));
      if (colors.some(other => Math.hypot(...other.map((value, index) => value - color[index])) < 64)) continue;
      colors.push(color);
      if (colors.length === 3) break;
    }
    return colors.length ? colors.map(color => `#${color.map(channel => channel.toString(16).padStart(2, "0")).join("")}`) : undefined;
  } catch {
    // A blocked image readback must not interrupt the launch or dirty the globe canvas.
    return undefined;
  }
}

function signedRingArea(ring) {
  const area = d3.geoArea({ type: "Polygon", coordinates: [ring] });
  return area > 2 * Math.PI ? area - 4 * Math.PI : area;
}

/** Natural Earth SVG winding is clockwise for exteriors in viewport space. */
function convertPath(path) {
  const polygons = [];
  const simplified = [];
  for (const segment of (path ?? "").split("M").slice(1)) {
    const raw = segment.slice(0, -1).split(" ").map(pair => pair.split(",").map(Number));
    const ring = [];
    const coarse = [];
    let area = 0;
    let last = raw[0];
    for (let index = 0; index < raw.length; index++) {
      const [x, y] = raw[index];
      const [nextX, nextY] = raw[(index + 1) % raw.length];
      area += x * nextY - y * nextX;
      const point = unprojectAtlas({ x, y });
      ring.push(point);
      if (index === 0 || (x - last[0]) ** 2 + (y - last[1]) ** 2 >= 1.2 ** 2) {
        coarse.push(point);
        last = raw[index];
      }
    }
    if (ring.length < 3) continue;
    ring.push(ring[0]);
    let retained = ring;
    if (coarse.length >= 3 && coarse.length < raw.length) {
      const candidate = [...coarse, coarse[0]];
      // A reversed spherical ring fills its complement, even if the original ring is an island.
      const areaRatio = signedRingArea(candidate) / signedRingArea(ring);
      if (areaRatio >= .65 && areaRatio <= 1.35) retained = candidate;
    }
    if (area >= 0 || !polygons.length) {
      polygons.push([ring]);
      simplified.push([retained]);
    } else {
      polygons.at(-1).push(ring);
      simplified.at(-1).push(retained);
    }
  }
  return [
    { type: "MultiPolygon", coordinates: polygons },
    { type: "MultiPolygon", coordinates: simplified }
  ];
}

function geometryCollection(geometries) {
  return { type: "GeometryCollection", geometries };
}

function unitVector([lng, lat]) {
  const azimuth = lng * radians;
  const elevation = lat * radians;
  const horizontal = Math.cos(elevation);
  return [horizontal * Math.cos(azimuth), horizontal * Math.sin(azimuth), Math.sin(elevation)];
}

function dotProduct(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function shapeCap(position, geometry) {
  if (!position.every(Number.isFinite)) return { radius: Math.PI, center: [0, 0, 0], minimum: -1 };
  const center = unitVector(position);
  let minimum = 1;
  for (const polygon of geometry.coordinates) {
    for (const ring of polygon) {
      for (const point of ring) minimum = Math.min(minimum, dotProduct(center, unitVector(point)));
    }
  }
  // A cap smaller than a hemisphere also contains the great-circle arcs between its vertices.
  const radius = minimum > 0 ? Math.acos(Math.max(-1, Math.min(1, minimum))) : Math.PI;
  return { radius, center, minimum: Math.cos(radius) - 1e-10 };
}

function shapeContains(shape, point, vector) {
  const { center, minimum } = shape.cap;
  return dotProduct(center, vector) >= minimum && d3.geoContains(shape.geometry[0], point);
}

function flagBoundsSamples(polygons) {
  const points = polygons.flatMap(([exterior]) => exterior.slice(0, -1).map(unitVector));
  const samples = new Set();
  for (const axis of flagBoundsAxes) {
    let low, high, minimum = Infinity, maximum = -Infinity;
    for (const point of points) {
      const coordinate = dotProduct(point, axis);
      if (coordinate < minimum) { low = point; minimum = coordinate; }
      if (coordinate > maximum) { high = point; maximum = coordinate; }
    }
    if (low) samples.add(low);
    if (high) samples.add(high);
  }
  return [...samples];
}

function flagSections([full, coarse]) {
  // Nearby islands share artwork. Distant territories use their own copy of the flag.
  const groups = [];
  for (const [index, polygon] of full.coordinates.entries()) {
    const centre = d3.geoCentroid({ type: "Polygon", coordinates: polygon });
    const cap = shapeCap(centre, { coordinates: [polygon] });
    const part = { index, cap };
    const group = [part];
    for (let groupIndex = groups.length - 1; groupIndex >= 0; groupIndex--) {
      if (groups[groupIndex].some(other => {
        const reach = cap.radius + other.cap.radius + neighboringFlagGap;
        return reach >= Math.PI || dotProduct(cap.center, other.cap.center) >= Math.cos(reach);
      })) group.push(...groups.splice(groupIndex, 1)[0]);
    }
    groups.push(group);
  }
  return groups.map(group => {
    const indices = group.map(({ index }) => index);
    const geometry = [full, coarse].map(source => ({
      type: "MultiPolygon", coordinates: indices.map(index => source.coordinates[index])
    }));
    return { geometry, samples: flagBoundsSamples(geometry[0].coordinates) };
  });
}

function prepareAtlas(atlas) {
  if (caches.has(atlas)) return caches.get(atlas);
  const countries = new Map(atlas.countries.map(entry => {
    const [x, y] = entry.anchor;
    const position = unprojectAtlas({ x, y });
    const [full, coarse] = convertPath(entry.path);
    return [entry.id, {
      ...entry,
      position,
      geometry: [full, d3.geoContains(coarse, position) ? coarse : full],
      cap: shapeCap(position, full)
    }];
  }));
  const byRegion = Object.keys(orbitCentres).map(region => [...countries.values()].filter(country => country.region === region));
  const contextLand = (atlas.context ?? []).filter(entry => entry.path).map(entry => {
    const geometry = convertPath(entry.path);
    return { geometry, cap: shapeCap(d3.geoCentroid(geometry[0]), geometry[0]) };
  });
  const result = {
    countries,
    byRegion,
    contextLand,
    pickable: [...countries.values()].filter(country => country.path),
    markers: [...countries.values()].filter(country => country.marker || !country.path)
  };
  caches.set(atlas, result);
  return result;
}

function viewFor(region, focus, countries) {
  const base = orbitCentres[region] ?? [2, 16];
  if (!focus?.length) return [...base, region === "world" ? 1.6 : 1.72];
  const points = focus.map(id => countries.get(id)?.position).filter(Boolean);
  if (!points.length) return [...base, 1.72];
  const center = d3.geoCentroid({ type: "MultiPoint", coordinates: points });
  if (!center.every(Number.isFinite)) return [...base, 1.72];
  const radius = Math.max(...points.map(point => d3.geoDistance(point, center)));
  return [...center, clamp(.59 / Math.sin(Math.max(.12, radius)), 1.55, 2.65)];
}

export function mountGlobe(host, atlas, {
  initial, focusIds, region = "world", desktop = false, onFrame, onPick, onInteraction, enabled = true, selection = {}
} = {}) {
  const model = prepareAtlas(atlas);
  const canvas = document.createElement("canvas");
  canvas.className = "map-svg globe-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
  host.prepend(canvas);
  const displayContext = canvas.getContext("2d");
  const motionCanvas = document.createElement("canvas");
  motionCanvas.className = "globe-motion-canvas";
  motionCanvas.setAttribute("aria-hidden", "true");
  motionCanvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:0;will-change:opacity";
  const motionContext = motionCanvas.getContext("2d");
  canvas.style.willChange = "opacity";
  canvas.after(motionCanvas);
  let ctx = displayContext;
  let showingMotion = false;
  const paper = desktop ? displayContext.createPattern(atlasPaper(), "repeat") : null;
  const projection = d3.geoOrthographic().clipAngle(90).precision(.45);
  const path = d3.geoPath(projection, ctx);
  const svgPath = d3.geoPath(projection);
  const paintOutlines = new Map();
  let outline;
  let outlineLevel = 0;
  const outlinePath = d3.geoPath(projection, {
    moveTo(x, y) {
      outline.shape.moveTo(x, y);
      extendOutline(x, y);
    },
    lineTo(x, y) {
      outline.shape.lineTo(x, y);
      extendOutline(x, y);
    },
    closePath() { outline.shape.closePath(); }
  });
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const listen = (node, event, handler, options) => node.addEventListener(event, handler, { ...options, signal: events.signal });

  const starting = desktop ? [2, 16, 1.02] : viewFor(region, focusIds, model.countries);
  let camera = Array.isArray(initial) && initial.length === 3 && initial.every(Number.isFinite) ? [...initial] : [...starting];
  camera[2] = clamp(camera[2], minZoom, maxZoom);
  let lastCamera;
  let size;
  let viewRadius = Math.PI / 2;
  let viewport;
  let turnSettle;
  let frame = null;
  let globeDirty = true;
  let aimDirty = false;
  let aimLayer;
  let motion;
  const paints = new Map();
  let animationUntil = 0;
  let route;
  let aimedCountry = null;
  let aimDwell;
  let aimView;
  let aimOrigin;
  let aimPointerX;
  let aimPointerY;
  let locked = false;
  let changed = true;
  let moved = false;
  let destroyed = false;
  const pointers = new Map();
  const watchedFlags = new Set();

  function requestFrame() {
    if (frame === null && !destroyed) frame = requestAnimationFrame(render);
  }

  function schedule() {
    globeDirty = true;
    requestFrame();
  }

  function configure() {
    const scale = size.radius * camera[2];
    const nextViewRadius = Math.asin(Math.min(1, (size.corner + viewportPadding) / scale));
    if (nextViewRadius !== viewRadius) {
      viewRadius = nextViewRadius;
      // At high zoom, clip geometry beyond the visible corners before projecting it.
      projection.clipAngle(viewRadius / radians);
    }
    projection.rotate([-camera[0], -camera[1]]).scale(scale).translate([size.x, size.y]);
    paintOutlines.clear();
    changed = false;
  }

  function extendOutline(x, y) {
    outline.left = Math.min(outline.left, x);
    outline.top = Math.min(outline.top, y);
    outline.right = Math.max(outline.right, x);
    outline.bottom = Math.max(outline.bottom, y);
  }

  function outlineFor(country) {
    if (!paintOutlines.has(country.id)) {
      const sections = country.flagSections.map(({ geometry, samples }) => {
        outline = { shape: new Path2D(), samples, left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
        outlinePath(geometry[outlineLevel]);
        return outline;
      });
      paintOutlines.set(country.id, sections);
    }
    return paintOutlines.get(country.id);
  }

  function regionOutline(countries, level) {
    const shape = new Path2D();
    const unpainted = [];
    for (const country of countries) {
      if (paints.has(country.id)) {
        for (const outline of outlineFor(country)) shape.addPath(outline.shape);
      } else unpainted.push(country.geometry[level]);
    }
    if (unpainted.length) d3.geoPath(projection, shape)(geometryCollection(unpainted));
    return shape;
  }

  function canvasViewport() {
    return viewport ??= canvas.getBoundingClientRect();
  }

  function invalidateViewport() {
    viewport = undefined;
  }

  function sizeCanvas() {
    invalidateViewport();
    const width = Math.max(1, host.clientWidth || host.getBoundingClientRect().width);
    const height = Math.max(1, host.clientHeight || host.getBoundingClientRect().height);
    const ratio = Math.min(2.5, devicePixelRatio || 1);
    if (size?.width === width && size.height === height && size.ratio === ratio) return;
    stopAimZoom();
    const movingRatio = Math.min(ratio, 1.5, Math.max(.85, Math.sqrt(motionPixelBudget / (width * height))));
    size = {
      width, height, ratio, movingRatio, x: width / 2, y: height / 2,
      corner: Math.hypot(width, height) / 2,
      radius: Math.min(width, height) * (desktop ? .452 : .473)
    };
    aimLayer?.setAttribute("viewBox", `0 0 ${width} ${height}`);
    changed = true;
    schedule();
  }

  function resizeBackingStore(context, ratio) {
    const { width, height } = size;
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (context.canvas.width !== pixelWidth) context.canvas.width = pixelWidth;
    if (context.canvas.height !== pixelHeight) context.canvas.height = pixelHeight;
    context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
  }

  function preparePaintSurface(moving) {
    // Each surface keeps its resolution through turns, avoiding resets on the visible layer.
    const buffered = moving && size.movingRatio < size.ratio;
    resizeBackingStore(displayContext, size.ratio);
    if (motionContext && size.movingRatio < size.ratio) resizeBackingStore(motionContext, size.movingRatio);
    const context = buffered && motionContext ? motionContext : displayContext;
    if (ctx !== context) {
      ctx = context;
      path.context(ctx);
    }
  }

  function presentPaintSurface() {
    const preview = ctx === motionContext;
    if (preview === showingMotion) return;
    showingMotion = preview;
    const appearing = preview ? motionCanvas : canvas;
    const departing = preview ? canvas : motionCanvas;
    appearing.style.opacity = "1";
    departing.style.opacity = "0";
  }

  function trace(shape, fill, stroke, lineWidth = 1) {
    ctx.beginPath();
    path(shape);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill("evenodd");
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  function visible(position) {
    return d3.geoDistance(camera, position) < Math.PI / 2;
  }

  function dot(position, size, fill, stroke = "#25263e") {
    if (!visible(position)) return;
    const [x, y] = projection(position);
    ctx.beginPath();
    ctx.ellipse(x, y, size, size * .91, -.2, 0, 2 * Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }

  function flagImage(id) {
    let image = flagImages.get(id);
    if (!image) {
      image = new Image();
      image.src = new URL(`./flags/${id.toLowerCase()}.svg`, import.meta.url);
      flagImages.set(id, image);
    }
    if (!image.complete && !watchedFlags.has(id)) {
      watchedFlags.add(id);
      listen(image, "load", schedule, { once: true });
    }
    return image;
  }

  function flagPaintColors(id) {
    if (flagPalettes.has(id)) return flagPalettes.get(id);
    const image = flagImage(id);
    if (!image.complete || !image.naturalWidth) return undefined;
    const colors = sampleFlagColors(image);
    flagPalettes.set(id, colors);
    return colors;
  }

  function paintFlagSection(section, image, source, spread, view, ink) {
    const { shape, samples, left, right, top, bottom } = section;
    if (!Number.isFinite(left) || left === right || top === bottom
        || left > size.width || right < 0 || top > size.height || bottom < 0) return;

    // Use the whole land section for texture placement, including points beyond the horizon.
    let x0 = left, x1 = right, y0 = top, y1 = bottom;
    for (const point of samples) {
      const x = size.x + view.radius * dotProduct(point, view.east);
      const y = size.y - view.radius * dotProduct(point, view.north);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    ctx.save();
    ctx.clip(shape, "evenodd");
    if (source) {
      const [x, y] = source;
      const extent = Math.hypot(Math.max(Math.abs(left - x), Math.abs(right - x)), Math.max(Math.abs(top - y), Math.abs(bottom - y)));
      const radius = Math.max(.08, extent * 1.09 * (1 - (1 - spread) ** 2));
      ctx.beginPath();
      for (let index = 0; index < 40; index++) {
        const angle = index * Math.PI / 20;
        const rim = radius * (1 + Math.sin(angle * 7) * .06 + Math.cos(angle * 9) * .035);
        const px = x + Math.cos(angle) * rim, py = y + Math.sin(angle) * rim;
        if (index === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.clip();
    }
    ctx.fillStyle = "#ffe18f";
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    if (image.complete && image.naturalWidth) ctx.drawImage(image, x0, y0, x1 - x0, y1 - y0);
    ctx.restore();
    if (spread >= 1) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = clamp(Math.min(right - left, bottom - top) * .16, .32, .9);
      ctx.stroke(shape);
    }
  }

  function paintFlag(paint, now, view, ink) {
    const { country, image, impact, start, duration } = paint;
    const spread = duration ? clamp((now - start) / duration, 0, 1) : 1;
    if (spread >= 1) paint.duration = 0;
    const source = impact && spread < 1 ? projection(impact) : null;
    const sections = outlineFor(country);
    if (!country.path && visible(country.position)) {
      const [x, y] = projection(country.position);
      const shape = new Path2D();
      shape.ellipse(x, y, 9, 8, -.19, 0, 2 * Math.PI);
      paintFlagSection({ shape, samples: [], left: x - 9, right: x + 9, top: y - 9, bottom: y + 9 }, image, source, spread, view, ink);
      return;
    }
    if (country.marker && country.path) {
      const span = Math.max(0, ...sections.map(({ left, right, top, bottom }) => Math.min(right - left, bottom - top)));
      if (span < 5) {
        ctx.save();
        ctx.globalAlpha = clamp((5 - span) / 3, 0, 1);
        dot(country.position, 2.45, "#fff1c7");
        ctx.restore();
      }
    }
    for (const section of sections) paintFlagSection(section, image, source, spread, view, ink);
  }

  function paintAimHighlight() {
    const country = aimedCountry;
    if (!country) {
      if (aimLayer) aimLayer.style.display = "none";
      return;
    }
    if (!aimLayer) {
      aimLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      aimLayer.classList.add("globe-aim");
      aimLayer.setAttribute("aria-hidden", "true");
      aimLayer.setAttribute("viewBox", `0 0 ${size.width} ${size.height}`);
      aimLayer.innerHTML = '<path fill="#fff" fill-opacity=".208" fill-rule="evenodd"/><ellipse fill="#fff" fill-opacity=".157" stroke="#fffdf6" stroke-opacity=".741" stroke-width="1.15"/>';
      motionCanvas.after(aimLayer);
    }
    aimLayer.style.display = "";
    const [silhouette, marker] = aimLayer.children;
    silhouette.setAttribute("d", country.path ? svgPath(country.geometry[0]) ?? "" : "");
    const showMarker = (country.marker || !country.path) && visible(country.position);
    marker.style.display = showMarker ? "" : "none";
    if (showMarker) {
      const [x, y] = projection(country.position);
      const radius = !country.path && paints.has(country.id) ? 10.2 : 4.5;
      marker.setAttribute("rx", radius);
      marker.setAttribute("ry", radius * .91);
      marker.setAttribute("transform", `translate(${x} ${y}) rotate(-11.46)`);
    }
  }

  function paintRoute() {
    const { line, origin, destination } = route;
    trace(line, null, "#263758c4", 3.1);
    ctx.setLineDash([5, 5]);
    trace(line, null, "#fff1af", 1.6);
    ctx.setLineDash([]);
    dot(origin, 5, "#ff9984");
    dot(destination, 4.4, "#f8dc76");
  }

  function paintAtmosphere(x, y, r, palette) {
    const feather = Math.min(27, r * .092);
    const glow = ctx.createRadialGradient(x, y, r * .96, x, y, r + feather);
    glow.addColorStop(0, palette.halo);
    glow.addColorStop(1, "transparent");
    ctx.fillStyle = glow;
    ctx.fillRect(x - r - feather, y - r - feather, 2 * (r + feather), 2 * (r + feather));
  }

  function paintRim(x, y, r, palette) {
    ctx.beginPath();
    for (let index = 0; index <= 160; index++) {
      const angle = index * Math.PI / 80;
      const offset = Math.sin(angle * 9) * .65 + Math.cos(angle * 13) * .31;
      const sx = x + Math.cos(angle) * (r + offset), sy = y + Math.sin(angle) * (r + offset);
      if (index === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.strokeStyle = desktop ? palette.rim : palette.border;
    ctx.lineWidth = desktop ? 3 : 2.5;
    ctx.stroke();
    if (!desktop) return;

    const sunlight = ctx.createLinearGradient(x - r, y, x + r * .35, y - r);
    sunlight.addColorStop(0, "transparent");
    sunlight.addColorStop(.40, palette.sun);
    sunlight.addColorStop(.68, palette.sun);
    sunlight.addColorStop(1, "transparent");
    ctx.beginPath();
    ctx.arc(x, y, Math.max(.1, r - 2.6), Math.PI * .95, Math.PI * 1.64);
    ctx.strokeStyle = sunlight;
    ctx.lineWidth = 1.9;
    ctx.stroke();
  }

  function paintGlobe(now) {
    const { width, height, x, y, radius, corner } = size;
    const r = radius * camera[2];
    const moving = pointers.size || motion || turnSettle !== undefined || aimDwell?.started !== undefined;
    preparePaintSurface(moving);
    const level = moving && camera[2] < 2.4 ? 1 : 0;
    if (outlineLevel !== level) {
      // Keep flag clipping aligned with the visible borders while the camera moves.
      outlineLevel = level;
      paintOutlines.clear();
    }
    const reusePaintOutlines = paints.size >= paintReuseThreshold;
    const palette = (desktop ? desktopPalettes : palettes)[document.documentElement.dataset.theme === "dark" ? "dark" : "light"];
    const viewCenter = unitVector(camera);
    const inView = ({ cap }) => {
      const reach = viewRadius + cap.radius;
      return reach >= Math.PI || dotProduct(viewCenter, cap.center) >= Math.cos(reach) - 1e-10;
    };

    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (desktop && r <= corner + 2) paintAtmosphere(x, y, r, palette);
    const ocean = desktop
      ? ctx.createRadialGradient(x - .38 * r, y - .46 * r, .04 * r, x - .12 * r, y - .14 * r, 1.08 * r)
      : ctx.createRadialGradient(x - .33 * r, y - .43 * r, .06 * r, x, y, 1.12 * r);
    for (const [index, colour] of palette.water.entries()) ocean.addColorStop(index / (palette.water.length - 1), colour);
    trace(sphere, ocean, null);

    trace(grid, null, palette.grid, .85);
    trace(geometryCollection(model.contextLand.filter(inView).map(shape => shape.geometry[level])), palette.context, palette.border, .66);
    for (let index = 0; index < model.byRegion.length; index++) {
      const countries = model.byRegion[index].filter(inView);
      const edge = desktop ? palette.coast : palette.border;
      const weight = desktop ? 2 : .81;
      const shape = reusePaintOutlines ? regionOutline(countries, level) : null;
      if (shape) {
        ctx.fillStyle = palette.land[index];
        ctx.fill(shape, "evenodd");
        ctx.strokeStyle = edge;
        ctx.lineWidth = weight;
        ctx.stroke(shape);
      } else {
        trace(geometryCollection(countries.map(country => country.geometry[level])), palette.land[index], edge, weight);
      }
      if (desktop) {
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = .92;
        if (shape) ctx.stroke(shape);
        else ctx.stroke();
      }
    }

    const wash = desktop
      ? ctx.createRadialGradient(x - .35 * r, y - .45 * r, .21 * r, x - .09 * r, y - .12 * r, 1.1 * r)
      : ctx.createLinearGradient(x - r, y - r, x + r, y + r);
    wash.addColorStop(0, palette.daylight);
    wash.addColorStop(desktop ? .56 : .64, "transparent");
    wash.addColorStop(1, palette.shade);
    trace(sphere, wash, null);
    if (paper) trace(sphere, paper, null);

    const marked = selection.hint ?? selection.correct ?? selection.located;
    const revealed = model.countries.get(marked);
    if (revealed && !paints.has(marked) && inView(revealed)) {
      trace(revealed.geometry[0], selection.hint ? "#ffebad8b" : null, "#fefaed", 1.9);
      dot(revealed.position, 5.4, "#ffd169");
    }
    for (const country of model.markers) {
      if (!paints.has(country.id) && country.id !== marked) dot(country.position, camera[2] >= 1.5 ? 3 : 2.45, "#fff1c7");
    }
    if (paints.size) {
      const azimuth = camera[0] * radians;
      const elevation = camera[1] * radians;
      const sinX = Math.sin(azimuth), cosX = Math.cos(azimuth), sinY = Math.sin(elevation);
      const view = { radius: r, east: [-sinX, cosX, 0], north: [-sinY * cosX, -sinY * sinX, Math.cos(elevation)] };
      for (const paint of paints.values()) {
        if (inView(paint.country)) paintFlag(paint, now, view, palette.border);
      }
    }
    if (route) paintRoute();

    if (r <= corner + 2) paintRim(x, y, r, palette);
    presentPaintSurface();
  }

  function render(now) {
    frame = null;
    if (!size || destroyed) return;
    applyInput();
    if (motion) {
      const progress = media.matches ? 1 : clamp((now - motion.start) / motion.duration, 0, 1);
      const ease = eased(progress);
      const scale = progress === 1 ? motion.target[2] : motion.fromZoom * (motion.target[2] / motion.fromZoom) ** ease;
      const position = motion.arc && progress < 1 ? motion.arc(ease) : motion.target;
      camera = [position[0], position[1], scale];
      changed = true;
      if (progress === 1) {
        if (motion.target === aimView) aimView = undefined;
        motion = null;
      }
    }
    advanceAimZoom(now);
    const drawGlobe = globeDirty || changed;
    if (changed) configure();
    if (drawGlobe) {
      globeDirty = false;
      paintGlobe(now);
    }
    if (!lastCamera || camera.some((value, index) => value !== lastCamera[index])) {
      lastCamera = [...camera];
      onFrame?.(lastCamera);
    }
    if (aimDirty || (drawGlobe && aimedCountry)) {
      aimDirty = false;
      paintAimHighlight();
    }
    if (motion || aimDwell?.started !== undefined || now < animationUntil) schedule();
  }

  function localPoint(clientX, clientY) {
    if (!size) return null;
    const rect = canvasViewport();
    return [(clientX - rect.left) * size.width / rect.width, (clientY - rect.top) * size.height / rect.height];
  }

  function aimPoint(clientX, clientY) {
    const point = localPoint(clientX, clientY);
    if (!point) return null;
    const [x, y] = point;
    const radius = size.radius * camera[2];
    if (x >= 0 && x < size.width && y >= 0 && y < size.height &&
        (x - size.x) ** 2 + (y - size.y) ** 2 <= radius ** 2) return point;
    return null;
  }

  function geographicAt(clientX, clientY) {
    const point = aimPoint(clientX, clientY);
    if (!point) return null;
    if (changed) configure();
    return projection.invert(point);
  }

  function mapPoint(clientX, clientY) {
    const geographic = geographicAt(clientX, clientY);
    return geographic ? projectAtlas(geographic) : null;
  }

  function hitTest(clientX, clientY) {
    const point = geographicAt(clientX, clientY);
    if (!point) return null;
    const vector = unitVector(point);
    let hit = null;
    for (const country of model.pickable) {
      if (shapeContains(country, point, vector)) {
        hit = country.id;
        break;
      }
    }
    const origin = projection(point);
    let nearest = hit ? 5 : 10;
    for (const country of model.markers) {
      if (!visible(country.position)) continue;
      const [x, y] = projection(country.position);
      const distance = Math.hypot(x - origin[0], y - origin[1]);
      if (distance < nearest) {
        nearest = distance;
        hit = country.id;
      }
    }
    return hit;
  }

  function turn(dx, dy) {
    stopAimZoom();
    aimView = undefined;
    const multiplier = 71 / Math.max(1, size.radius * camera[2]);
    camera[0] = longitude(camera[0] - dx * multiplier);
    camera[1] = clamp(camera[1] + dy * multiplier, -87, 87);
    changed = true;
  }

  function settleTurn() {
    clearTimeout(turnSettle);
    turnSettle = setTimeout(() => {
      turnSettle = undefined;
      schedule();
    }, turnSettleDelay);
  }

  function placeGeographic([lon, lat], [x, y], scale) {
    const radius = size.radius * scale;
    const east = (x - size.x) / radius;
    const north = (size.y - y) / radius;
    const depthSquared = 1 - east ** 2 - north ** 2;
    const latitudeRadius = Math.cos(lat * radians);
    if (depthSquared <= 0 || Math.abs(east) >= latitudeRadius) return false;

    // Solve for the north-up camera that keeps this geographic point at the given screen position.
    const yaw = Math.asin(east / latitudeRadius);
    const farLongitude = Math.cos((lon - camera[0]) * radians) < 0;
    const offset = farLongitude ? Math.PI - yaw : yaw;
    const pitch = Math.atan2(Math.sin(lat * radians), latitudeRadius * Math.cos(offset))
      - Math.atan2(north, Math.sqrt(depthSquared));
    const latitude = longitude(pitch / radians);
    if (Math.abs(latitude) > 87) return false;
    camera = [longitude(lon - offset / radians), latitude, scale];
    changed = true;
    return true;
  }

  function stopAimZoom() {
    if (!aimDwell) return;
    clearTimeout(aimDwell.timeout);
    aimDwell.timeout = undefined;
    aimDwell.started = undefined;
  }

  function startAimZoom() {
    aimDwell.timeout = undefined;
    if (locked || destroyed || media.matches || motion || pointers.size || camera[2] >= maxZoom) return;
    const anchor = geographicAt(aimDwell.x, aimDwell.y);
    if (!anchor) return;
    if (!aimView) {
      aimView = [...camera];
      aimOrigin = anchor;
    }
    aimDwell.anchor = anchor;
    aimDwell.started = performance.now();
    aimDwell.fromZoom = camera[2];
    schedule();
  }

  function advanceAimZoom(now) {
    if (aimDwell?.started === undefined) return;
    if (media.matches) {
      stopAimZoom();
      return;
    }
    const { started, fromZoom, x, y } = aimDwell;
    const elapsed = Math.max(0, now - started);
    // Taper the zoom rate as a percentage of the current scale.
    const approach = (maxZoom / fromZoom - 1) * Math.exp(-elapsed * aimZoomRate);
    const scale = approach < .005 ? maxZoom : maxZoom / (1 + approach);
    if (scale !== camera[2]) {
      aimDwell.anchor ??= geographicAt(x, y);
      if (!aimDwell.anchor || !placeGeographic(aimDwell.anchor, localPoint(x, y), scale)) {
        camera[2] = scale;
        changed = true;
        aimDwell.anchor = null;
      }
    }
    if (scale === maxZoom) stopAimZoom();
  }

  function pinch(a, b) {
    const oldX = (a.appliedX + b.appliedX) / 2;
    const oldY = (a.appliedY + b.appliedY) / 2;
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    const previous = Math.hypot(a.appliedX - b.appliedX, a.appliedY - b.appliedY);
    const span = Math.hypot(a.x - b.x, a.y - b.y);
    const scale = previous > 8 && span > 8 ? clamp(camera[2] * span / previous, minZoom, maxZoom) : camera[2];
    const anchor = geographicAt(oldX, oldY);
    if (anchor && placeGeographic(anchor, localPoint(x, y), scale)) return;
    turn(x - oldX, y - oldY);
    camera[2] = scale;
  }

  function animateZoom(factor) {
    stopAimZoom();
    aimView = undefined;
    const pending = motion?.type === "zoom" ? motion.target[2] : camera[2];
    const scale = clamp(pending * factor, minZoom, maxZoom);
    if (scale === pending) return;
    if (media.matches) {
      motion = null;
      camera[2] = scale;
      changed = true;
    } else if (scale !== camera[2]) {
      motion = {
        type: "zoom", start: performance.now(), duration: zoomDuration,
        fromZoom: camera[2], target: [camera[0], camera[1], scale]
      };
    } else motion = null;
    schedule();
  }

  function applyInput() {
    if (!moved || !pointers.size) return;
    const [a, b] = pointers.values();
    const dx = a.x - a.appliedX;
    const dy = a.y - a.appliedY;
    if (b && a.type === "touch" && b.type === "touch") {
      if (!(dx || dy || b.x !== b.appliedX || b.y !== b.appliedY)) return;
      pinch(a, b);
    } else {
      if (!(dx || dy)) return;
      turn(dx, dy);
    }
    for (const pointer of pointers.values()) {
      pointer.appliedX = pointer.x;
      pointer.appliedY = pointer.y;
    }
    onInteraction?.();
  }

  function flyTo(target, duration = 360) {
    stopAimZoom();
    aimView = undefined;
    if (media.matches) {
      motion = null;
      camera = [...target];
      changed = true;
    } else motion = { type: "flight", arc: d3.geoInterpolate(camera, target), start: performance.now(), duration, fromZoom: camera[2], target };
    schedule();
  }

  function restoreAimView(view = aimView) {
    stopAimZoom();
    aimDwell = undefined;
    aimView = undefined;
    if (!view?.some((value, index) => value !== camera[index])) return;
    flyTo(view, aimReturnDuration);
    if (motion) aimView = view;
  }

  function choose(x, y, keyboard = false) {
    if (enabled && !locked) onPick?.(x, y, keyboard);
  }

  listen(canvas, "pointerdown", event => {
    if (locked || event.button !== 0 || pointers.size === 2) return;
    stopAimZoom();
    aimView = undefined;
    motion = null;
    if (!pointers.size) moved = false;
    else moved = true;
    const x = event.clientX, y = event.clientY;
    pointers.set(event.pointerId, { x, y, appliedX: x, appliedY: y, type: event.pointerType });
    canvas.setPointerCapture(event.pointerId);
  });
  listen(canvas, "pointermove", event => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    moved ||= (pointer.x - pointer.appliedX) ** 2 + (pointer.y - pointer.appliedY) ** 2 > 5 ** 2;
    if (moved) schedule();
  });
  function release(event) {
    if (!pointers.has(event.pointerId)) return;
    applyInput();
    pointers.delete(event.pointerId);
    if (!moved && event.type === "pointerup") {
      if (event.pointerType === "touch") onInteraction?.();
      choose(event.clientX, event.clientY);
    }
    if (!pointers.size) schedule();
  }
  listen(canvas, "pointerup", release);
  listen(canvas, "pointercancel", release);
  listen(canvas, "lostpointercapture", release);
  listenToTrackpad(canvas, {
    signal: events.signal,
    canMove: () => !locked && !pointers.size,
    pan(dx, dy) {
      settleTurn();
      motion = null;
      turn(-dx, -dy);
      onInteraction?.();
      schedule();
    },
    zoom(factor, x, y) {
      const scale = clamp(camera[2] * factor, minZoom, maxZoom);
      if (scale === camera[2]) return;
      const anchor = geographicAt(x, y);
      stopAimZoom();
      aimView = undefined;
      settleTurn();
      motion = null;
      if (!anchor || !placeGeographic(anchor, localPoint(x, y), scale)) {
        camera[2] = scale;
        changed = true;
      }
      onInteraction?.();
      schedule();
    }
  });

  listen(host, "keydown", event => {
    if (event.target !== host || locked) return;
    const steps = { ArrowLeft: [32, 0], ArrowRight: [-32, 0], ArrowUp: [0, 32], ArrowDown: [0, -32] };
    const step = steps[event.key];
    if (step) {
      motion = null;
      settleTurn();
      turn(...step);
    } else if (event.key === "=" || event.key === "+") animateZoom(zoomStep);
    else if (event.key === "-") animateZoom(1 / zoomStep);
    else if (event.key === "0") flyTo(starting);
    else if (event.key === "Enter" || event.key === " ") {
      const rect = canvasViewport();
      choose(rect.left + rect.width / 2, rect.top + rect.height / 2, true);
    } else return;
    if (event.key !== "Enter" && event.key !== " ") onInteraction?.();
    event.preventDefault();
    schedule();
  });

  for (const control of host.querySelectorAll("[data-zoom]")) {
    listen(control, "click", () => {
      if (locked) return;
      if (control.dataset.zoom === "reset") flyTo(starting);
      else animateZoom(control.dataset.zoom === "in" ? zoomStep : 1 / zoomStep);
      onInteraction?.();
    });
  }

  const resize = new ResizeObserver(sizeCanvas);
  resize.observe(host);
  const theme = new MutationObserver(schedule);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  listen(window, "resize", sizeCanvas);
  listen(window, "scroll", invalidateViewport, { capture: true, passive: true });
  sizeCanvas();

  if (selection.target) flagImage(selection.target);
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopAimZoom();
      clearTimeout(turnSettle);
      events.abort();
      resize.disconnect();
      theme.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      canvas.remove();
      motionCanvas.remove();
      aimLayer?.remove();
    },
    flush() {
      if (frame !== null) cancelAnimationFrame(frame);
      render(performance.now());
    },
    coordinatesAt: mapPoint,
    canAim: (x, y) => Boolean(aimPoint(x, y)),
    isContextLand(atlasPoint) {
      const point = unprojectAtlas(atlasPoint);
      if (!point) return false;
      const vector = unitVector(point);
      return model.contextLand.some(shape => shapeContains(shape, point, vector));
    },
    countryOutline(countryId) {
      const country = model.countries.get(countryId);
      if (!size || !country?.path) return null;
      if (changed) configure();
      const d = svgPath(country.geometry[0]);
      if (!d) return null;
      const { left: x, top: y, width, height } = canvasViewport();
      return { d, x, y, scaleX: width / size.width, scaleY: height / size.height };
    },
    hitTest,
    containsPoint(countryId, atlasPoint) {
      const country = model.countries.get(countryId);
      return Boolean(country?.path && d3.geoContains(country.geometry[0], unprojectAtlas(atlasPoint)));
    },
    flagPaintColors,
    getAimView: () => aimView,
    restoreAimView,
    setAimHighlight(countryId, x, y, pointerX, pointerY) {
      const pointerMoved = Number.isFinite(pointerX) && (pointerX !== aimPointerX || pointerY !== aimPointerY);
      aimPointerX = pointerX;
      aimPointerY = pointerY;
      const aiming = enabled && !locked && Number.isFinite(x) && Number.isFinite(y);
      if (aiming && aimView && aimOrigin && !motion && pointerMoved) {
        const point = geographicAt(x, y);
        if (point && d3.geoDistance(aimOrigin, point) > aimDriftLimit) restoreAimView();
      }
      const country = enabled && !locked ? model.countries.get(countryId) ?? null : null;
      if (!aiming || (country !== aimedCountry && aimDwell?.started === undefined)) {
        stopAimZoom();
        aimDwell = undefined;
      }
      if (country !== aimedCountry) {
        aimedCountry = country;
        aimDirty = true;
        requestFrame();
      }
      if (!aiming) return;
      if (aimDwell) {
        if (aimDwell.x !== x || aimDwell.y !== y) {
          aimDwell.x = x;
          aimDwell.y = y;
          aimDwell.anchor = null;
        }
      } else if (country && !media.matches && !pointers.size && !motion && !destroyed && camera[2] < maxZoom) {
        aimDwell = { x, y, timeout: setTimeout(startAimZoom, aimDwellDelay) };
      }
    },
    setLocked(value) {
      locked = Boolean(value);
      if (locked) {
        stopAimZoom();
        aimDirty ||= Boolean(aimedCountry);
        aimedCountry = null;
        aimDwell = undefined;
        clearTimeout(turnSettle);
        turnSettle = undefined;
        motion = null;
        pointers.clear();
        schedule();
      }
    },
    focus(countryId, detail = false) {
      const country = model.countries.get(countryId);
      if (!country) return;
      if (!detail) flyTo(viewFor(country.region, null, model.countries));
      else flyTo([...country.position, country.marker ? 3.2 : 2.4]);
    },
    reveal(countryId) {
      const country = model.countries.get(countryId);
      if (!country || visible(country.position) && d3.geoDistance(camera, country.position) < .42 / camera[2]) return;
      flyTo([...country.position, country.marker ? 2.6 : 1.85]);
    },
    showFlag(countryId, atlasPoint, duration = 0) {
      const country = model.countries.get(countryId);
      if (!country) return;
      country.flagSections ??= flagSections(country.geometry);
      const origin = atlasPoint ? unprojectAtlas(atlasPoint) : null;
      const paint = { country, image: flagImage(countryId), impact: origin, duration: origin && !media.matches ? duration : 0, start: performance.now() };
      paints.set(countryId, paint);
      animationUntil = Math.max(animationUntil, paint.start + paint.duration);
      schedule();
    },
    showMiss(miss, viewBeforeAim) {
      if (!miss?.origin || !miss.destination) return;
      const origin = unprojectAtlas(miss.origin);
      const destination = unprojectAtlas(miss.destination);
      const coordinates = miss.route?.length ? miss.route : [origin, destination];
      route = { origin, destination, line: { type: "LineString", coordinates } };
      const distance = d3.geoDistance(origin, destination);
      const reference = viewBeforeAim ?? camera;
      const [lon, lat, zoom] = reference;
      if (Math.max(d3.geoDistance(reference, origin), d3.geoDistance(reference, destination)) < .68 / zoom) {
        flyTo(viewBeforeAim ?? [lon, lat, Math.max(minZoom, zoom * .85)]);
        return;
      }
      const midpoint = d3.geoInterpolate(origin, destination)(.5);
      const fit = clamp(.78 / Math.sin(Math.max(.13, distance / 2 + .09)), minZoom, Math.min(2.6, Math.max(minZoom, zoom * .85)));
      flyTo([...midpoint, fit]);
    }
  };
}
