import "./vendor/d3-array.min.js";
import "./vendor/d3-geo.min.js";
import { projectAtlas, unprojectAtlas } from "./distance.js?v=0.1.0";

const d3 = globalThis.d3;
const sphere = { type: "Sphere" };
const grid = d3.geoGraticule().step([20, 20])();
const caches = new WeakMap();
const flagImages = new Map();
const flagPalettes = new Map();
const residueOutline = new Path2D("M-17 0C-20-1-14-4-10-4C-8-7-4-6-1-5C2-6 5-5 8-4C12-5 16-3 18-2C22 0 17 3 12 3C10 6 5 4 2 5C-2 7-6 3-9 5C-12 5-12 2-16 3C-21 3-20 1-17 0Z");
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

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const longitude = value => ((value + 180) % 360 + 360) % 360 - 180;
const minZoom = .78;
const maxZoom = 12;
const zoomDuration = 205;
const zoomStep = 1.25;
const radians = Math.PI / 180;
const eased = fraction => 1 - (1 - fraction) ** 3;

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
    const retained = coarse.length < 3 ? ring : [...coarse, coarse[0]];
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

function prepareAtlas(atlas) {
  if (caches.has(atlas)) return caches.get(atlas);
  const countries = new Map(atlas.countries.map(entry => {
    const [x, y] = entry.anchor;
    return [entry.id, {
      ...entry,
      position: unprojectAtlas({ x, y }),
      geometry: convertPath(entry.path)
    }];
  }));
  const groups = Object.keys(orbitCentres).map(region => [...countries.values()].filter(country => country.region === region));
  const byRegion = groups.map(group => [0, 1].map(level => geometryCollection(group.map(country => country.geometry[level]))));
  const context = (atlas.context ?? []).map(entry => convertPath(entry.path));
  const result = {
    countries,
    byRegion,
    markers: [...countries.values()].filter(country => country.marker || !country.path),
    context: [0, 1].map(level => geometryCollection(context.map(shape => shape[level])))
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
  initial, focusIds, region = "world", onFrame, onPick, onUserMove, enabled = true, selection = {}
} = {}) {
  const model = prepareAtlas(atlas);
  const canvas = document.createElement("canvas");
  canvas.className = "map-svg globe-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.touchAction = "none";
  host.prepend(canvas);
  const ctx = canvas.getContext("2d");
  const projection = d3.geoOrthographic().clipAngle(90).precision(.45);
  const path = d3.geoPath(projection, ctx);
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const listen = (node, event, handler, options) => node.addEventListener(event, handler, { ...options, signal: events.signal });

  const starting = viewFor(region, focusIds, model.countries);
  let camera = Array.isArray(initial) && initial.length === 3 && initial.every(Number.isFinite) ? [...initial] : [...starting];
  camera[2] = clamp(camera[2], minZoom, maxZoom);
  let lastCamera;
  let size;
  let frame = null;
  let motion;
  let paint;
  let residue;
  let route;
  let locked = false;
  let changed = true;
  let moved = false;
  let destroyed = false;
  const pointers = new Map();
  const watchedFlags = new Set();

  function schedule() {
    if (frame === null && !destroyed) frame = requestAnimationFrame(render);
  }

  function configure() {
    projection.rotate([-camera[0], -camera[1]]).scale(size.radius * camera[2]).translate([size.x, size.y]);
    changed = false;
  }

  function sizeCanvas() {
    const rect = host.getBoundingClientRect();
    const width = Math.max(1, host.clientWidth || rect.width);
    const height = Math.max(1, host.clientHeight || rect.height);
    const ratio = Math.min(2.5, devicePixelRatio || 1);
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width === pixelWidth && canvas.height === pixelHeight && size) return;
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    size = { width, height, x: width / 2, y: height / 2, radius: Math.min(width, height) * .473 };
    changed = true;
    schedule();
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

  function leaveResidue(id, position, duration = 0) {
    if (!position) return;
    const [lon, lat] = position;
    const local = d3.geoRotation([-lon, -lat]).invert;
    residue = {
      position,
      east: local([1, 0]),
      south: local([0, -1]),
      image: flagImage(id),
      start: performance.now(),
      duration: media.matches ? 0 : Math.min(duration, 240)
    };
    schedule();
  }

  function paintResidue(now) {
    const { position, east, south, image, start, duration } = residue;
    const progress = duration ? clamp((now - start) / duration, 0, 1) : 1;
    if (progress === 1) residue.duration = 0;
    const depth = Math.cos(d3.geoDistance(camera, position));
    if (depth <= 0) return;
    const [x, y] = projection(position);
    const [eastX, eastY] = projection(east);
    const [southX, southY] = projection(south);
    const basis = projection.scale() * Math.sin(Math.PI / 180);
    const settle = 1 - (1 - progress) ** 3;
    const scale = clamp(.83 + (camera[2] - 1.45) * .16, .72, 1.29);

    ctx.save();
    // Orient the flattened puddle on the surface so the silhouette follows the globe's curvature.
    ctx.transform((eastX - x) / basis, (eastY - y) / basis, (southX - x) / basis, (southY - y) / basis, x, y);
    ctx.rotate(-.13);
    ctx.scale(scale * (.65 + .35 * settle + .12 * Math.sin(progress * Math.PI)), scale * (1.27 - .27 * settle));
    ctx.globalAlpha *= clamp(depth * 5, 0, 1);

    ctx.save();
    ctx.translate(0, 1.5);
    ctx.fillStyle = "#26223259";
    ctx.fill(residueOutline);
    ctx.restore();

    ctx.save();
    ctx.clip(residueOutline);
    ctx.globalAlpha *= .9;
    ctx.fillStyle = "#f7e5b1";
    ctx.fillRect(-22, -8, 44, 16);
    if (image.complete && image.naturalWidth) ctx.drawImage(image, -22, -8, 44, 16);
    ctx.restore();

    ctx.strokeStyle = "#241f32c7";
    ctx.lineWidth = 1.05;
    ctx.stroke(residueOutline);
    ctx.beginPath();
    ctx.moveTo(-11.5, -.9);
    ctx.quadraticCurveTo(-8, -3.2, -4.7, -2.5);
    ctx.strokeStyle = "#fff9e8b3";
    ctx.lineWidth = .85;
    ctx.stroke();
    ctx.restore();
  }

  function tracePaint(country, isBadge, x, y) {
    ctx.beginPath();
    if (isBadge) ctx.ellipse(x, y, 9, 8, -.19, 0, 2 * Math.PI);
    else path(country.geometry[0]);
  }

  function paintFlag(now) {
    const { country, image, impact, start, duration } = paint;
    const spread = duration ? clamp((now - start) / duration, 0, 1) : 1;
    if (spread >= 1) paint.duration = 0;
    const [[left, top], [right, bottom]] = path.bounds(country.geometry[0]);
    const small = (!country.path || country.marker && Math.min(right - left, bottom - top) < 12) && visible(country.position);
    if (!small && (!Number.isFinite(left) || left === right || top === bottom)) return;
    const [bx, by] = small ? projection(country.position) : [0, 0];
    const x0 = small ? bx - 9 : left, x1 = small ? bx + 9 : right;
    const y0 = small ? by - 9 : top, y1 = small ? by + 9 : bottom;
    ctx.save();
    tracePaint(country, small, bx, by);
    ctx.clip("evenodd");
    if (impact && spread < 1) {
      const [x, y] = projection(impact);
      const extent = Math.hypot(Math.max(Math.abs(x0 - x), Math.abs(x1 - x)), Math.max(Math.abs(y0 - y), Math.abs(y1 - y)));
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
      tracePaint(country, small, bx, by);
      ctx.strokeStyle = "#fff9df";
      ctx.lineWidth = 1.6;
      ctx.stroke();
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

  function paintGlobe(now) {
    const { width, height, x, y, radius } = size;
    const r = radius * camera[2];
    const moving = pointers.size || motion;
    const level = moving && camera[2] < 2.4 ? 1 : 0;
    const palette = palettes[document.documentElement.dataset.theme === "dark" ? "dark" : "light"];
    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const ocean = ctx.createRadialGradient(x - .33 * r, y - .43 * r, .06 * r, x, y, 1.12 * r);
    for (const [index, colour] of palette.water.entries()) ocean.addColorStop(index / 2, colour);
    trace(sphere, ocean, null);

    trace(grid, null, palette.grid, .85);
    trace(model.context[level], palette.context, palette.border, .66);
    for (let index = 0; index < model.byRegion.length; index++) {
      trace(model.byRegion[index][level], palette.land[index], palette.border, .81);
    }

    const wash = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
    wash.addColorStop(0, palette.daylight);
    wash.addColorStop(.64, "transparent");
    wash.addColorStop(1, palette.shade);
    trace(sphere, wash, null);

    const marked = selection.hint ?? selection.correct ?? selection.located;
    if (marked && paint?.country.id !== marked && model.countries.has(marked)) {
      const country = model.countries.get(marked);
      trace(country.geometry[0], selection.hint ? "#ffebad8b" : null, "#fefaed", 1.9);
      dot(country.position, 5.4, "#ffd169");
    }
    for (const country of model.markers) {
      if (country.id !== paint?.country.id && country.id !== marked) dot(country.position, camera[2] >= 1.5 ? 3 : 2.45, "#fff1c7");
    }
    if (paint) paintFlag(now);
    if (residue) paintResidue(now);
    if (route) paintRoute();

    if (r <= Math.hypot(x, y) + 2) {
      ctx.beginPath();
      for (let index = 0; index <= 160; index++) {
        const angle = index * Math.PI / 80;
        const offset = Math.sin(angle * 9) * .65 + Math.cos(angle * 13) * .31;
        const sx = x + Math.cos(angle) * (r + offset), sy = y + Math.sin(angle) * (r + offset);
        if (index === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  function render(now) {
    frame = null;
    if (!size || destroyed) return;
    applyInput();
    if (motion) {
      const progress = media.matches ? 1 : clamp((now - motion.start) / motion.duration, 0, 1);
      const ease = eased(progress);
      const scale = progress === 1 ? motion.target[2] : motion.fromZoom * (motion.target[2] / motion.fromZoom) ** ease;
      if (motion.type === "zoom") applyScale(scale, motion.anchor);
      else {
        const position = progress === 1 ? motion.target : motion.arc(ease);
        camera = [position[0], position[1], scale];
        changed = true;
      }
      if (progress === 1) motion = null;
    }
    if (changed) configure();
    paintGlobe(now);
    if (!lastCamera || camera.some((value, index) => value !== lastCamera[index])) {
      lastCamera = [...camera];
      onFrame?.(lastCamera);
    }
    if (motion || paint?.duration || residue?.duration) schedule();
  }

  function localPoint(clientX, clientY) {
    if (!size) return null;
    const rect = canvas.getBoundingClientRect();
    return [(clientX - rect.left) * size.width / rect.width, (clientY - rect.top) * size.height / rect.height];
  }

  function geographicAtLocal(x, y) {
    const radius = size.radius * camera[2];
    if (x < 0 || x >= size.width || y < 0 || y >= size.height ||
        (x - size.x) ** 2 + (y - size.y) ** 2 > radius ** 2) return null;
    if (changed) configure();
    return projection.invert([x, y]);
  }

  function geographicAt(clientX, clientY) {
    const point = localPoint(clientX, clientY);
    return point ? geographicAtLocal(point[0], point[1]) : null;
  }

  function mapPoint(clientX, clientY) {
    const geographic = geographicAt(clientX, clientY);
    return geographic ? projectAtlas(geographic) : null;
  }

  function hitTest(clientX, clientY) {
    const point = geographicAt(clientX, clientY);
    if (!point) return null;
    let hit = null;
    for (const country of model.countries.values()) {
      if (country.path && d3.geoContains(country.geometry[0], point)) {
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
    const multiplier = 71 / Math.max(1, size.radius * camera[2]);
    camera[0] = longitude(camera[0] - dx * multiplier);
    camera[1] = clamp(camera[1] + dy * multiplier, -87, 87);
    changed = true;
  }

  function zoomAnchor(clientX, clientY) {
    const point = Number.isFinite(clientX) ? localPoint(clientX, clientY) : null;
    if (!point) return null;
    const [x, y] = point;
    const geographic = geographicAtLocal(x, y);
    return geographic ? { x: x / size.width, y: y / size.height, geographic } : null;
  }

  function applyScale(scale, anchor) {
    if (scale === camera[2]) return;
    camera[2] = scale;
    changed = true;
    if (!anchor) return;
    const radius = size.radius * scale;
    const east = (anchor.x * size.width - size.x) / radius;
    const north = (size.y - anchor.y * size.height) / radius;
    const depthSquared = 1 - east ** 2 - north ** 2;
    if (depthSquared <= 0) return;

    // Solve the north-up orthographic rotation for the point under the cursor.
    const [lon, lat] = anchor.geographic;
    const anchorLat = lat * radians;
    const latitudeRadius = Math.cos(anchorLat);
    if (Math.abs(east) >= latitudeRadius) return;
    const yaw = Math.asin(east / latitudeRadius);
    const farLongitude = Math.cos((lon - camera[0]) * radians) < 0;
    const offset = farLongitude ? Math.PI - yaw : yaw;
    const pitch = Math.atan2(Math.sin(anchorLat), latitudeRadius * Math.cos(offset))
      - Math.atan2(north, Math.sqrt(depthSquared));
    camera[0] = longitude(lon - offset / radians);
    camera[1] = clamp(longitude(pitch / radians), -87, 87);
  }

  function animateZoom(factor, x, y) {
    const pending = motion?.type === "zoom" ? motion.target[2] : camera[2];
    const scale = clamp(pending * factor, minZoom, maxZoom);
    if (scale === pending && motion?.type === "zoom") return;
    const anchor = zoomAnchor(x, y);
    if (media.matches) {
      motion = null;
      applyScale(scale, anchor);
    } else if (scale !== camera[2]) {
      motion = {
        type: "zoom", start: performance.now(), duration: zoomDuration,
        fromZoom: camera[2], target: [camera[0], camera[1], scale], anchor
      };
    } else motion = null;
    schedule();
  }

  function applyInput() {
    if (!moved || !pointers.size) return;
    const [a, b] = pointers.values();
    const ax = a.x - a.appliedX, ay = a.y - a.appliedY;
    if (b) {
      const bx = b.x - b.appliedX, by = b.y - b.appliedY;
      if (ax || ay || bx || by) {
        const previous = Math.hypot(a.appliedX - b.appliedX, a.appliedY - b.appliedY);
        const span = Math.hypot(a.x - b.x, a.y - b.y);
        turn((ax + bx) / 2, (ay + by) / 2);
        if (previous && span) {
          const anchor = zoomAnchor((a.x + b.x) / 2, (a.y + b.y) / 2);
          applyScale(clamp(camera[2] * span / previous, minZoom, maxZoom), anchor);
        }
        onUserMove?.();
      }
      b.appliedX = b.x;
      b.appliedY = b.y;
    } else if (ax || ay) {
      turn(ax, ay);
      onUserMove?.();
    }
    a.appliedX = a.x;
    a.appliedY = a.y;
  }

  function flyTo(target) {
    if (media.matches) {
      motion = null;
      camera = [...target];
      changed = true;
    } else motion = { type: "flight", arc: d3.geoInterpolate(camera, target), start: performance.now(), duration: 360, fromZoom: camera[2], target };
    schedule();
  }

  function choose(x, y, keyboard = false) {
    if (enabled && !locked) onPick?.(x, y, keyboard);
  }

  listen(canvas, "pointerdown", event => {
    if (locked || event.button !== 0 || pointers.size === 2) return;
    motion = null;
    if (!pointers.size) moved = false;
    else moved = true;
    const x = event.clientX, y = event.clientY;
    pointers.set(event.pointerId, { x, y, appliedX: x, appliedY: y });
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
    if (!moved && event.type === "pointerup") choose(event.clientX, event.clientY);
    if (!pointers.size) schedule();
  }
  listen(canvas, "pointerup", release);
  listen(canvas, "pointercancel", release);
  listen(canvas, "lostpointercapture", release);
  listen(canvas, "wheel", event => {
    if (locked || pointers.size) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 15 : event.deltaMode === 2 ? size.height : 1);
    if (!delta) return;
    animateZoom(Math.exp(-clamp(delta, -180, 180) * .0016), event.clientX, event.clientY);
    onUserMove?.();
  }, { passive: false });

  listen(host, "keydown", event => {
    if (event.target !== host || locked) return;
    const steps = { ArrowLeft: [32, 0], ArrowRight: [-32, 0], ArrowUp: [0, 32], ArrowDown: [0, -32] };
    const step = steps[event.key];
    if (step) {
      motion = null;
      turn(...step);
    } else if (event.key === "=" || event.key === "+") animateZoom(zoomStep);
    else if (event.key === "-") animateZoom(1 / zoomStep);
    else if (event.key === "0") flyTo(starting);
    else if (event.key === "Enter" || event.key === " ") {
      const rect = canvas.getBoundingClientRect();
      choose(rect.left + rect.width / 2, rect.top + rect.height / 2, true);
    } else return;
    if (event.key !== "Enter" && event.key !== " ") onUserMove?.();
    event.preventDefault();
    schedule();
  });

  for (const control of host.querySelectorAll("[data-zoom]")) {
    listen(control, "click", () => {
      if (locked) return;
      if (control.dataset.zoom === "reset") flyTo(starting);
      else animateZoom(control.dataset.zoom === "in" ? zoomStep : 1 / zoomStep);
      onUserMove?.();
    });
  }

  const resize = new ResizeObserver(sizeCanvas);
  resize.observe(host);
  const theme = new MutationObserver(schedule);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  listen(window, "resize", sizeCanvas);
  sizeCanvas();

  if (selection.target) flagImage(selection.target);
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      events.abort();
      resize.disconnect();
      theme.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      canvas.remove();
    },
    flush() {
      if (frame !== null) cancelAnimationFrame(frame);
      render(performance.now());
    },
    coordinatesAt: mapPoint,
    hitTest,
    flagPaintColors,
    setLocked(value) {
      locked = Boolean(value);
      if (locked) {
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
    showFlag(countryId, impact, duration = 0) {
      const country = model.countries.get(countryId);
      if (!country) return;
      const origin = impact ? geographicAt(impact.x, impact.y) : null;
      paint = { country, image: flagImage(countryId), impact: origin, duration: origin && !media.matches ? duration : 0, start: performance.now() };
      if (origin) leaveResidue(countryId, origin, duration);
      schedule();
    },
    showResidue(countryId, atlasPoint) {
      if (model.countries.has(countryId)) leaveResidue(countryId, unprojectAtlas(atlasPoint));
    },
    showMiss(miss) {
      if (!miss?.origin || !miss.destination) return;
      const origin = unprojectAtlas(miss.origin);
      const destination = unprojectAtlas(miss.destination);
      const coordinates = miss.route?.length ? miss.route : [origin, destination];
      route = { origin, destination, line: { type: "LineString", coordinates } };
      const distance = d3.geoDistance(origin, destination);
      if (visible(origin) && visible(destination) &&
          Math.max(d3.geoDistance(camera, origin), d3.geoDistance(camera, destination)) < .68 / camera[2]) {
        flyTo([camera[0], camera[1], Math.max(.78, camera[2] * .85)]);
        return;
      }
      const midpoint = d3.geoInterpolate(origin, destination)(.5);
      const fit = clamp(.78 / Math.sin(Math.max(.13, distance / 2 + .09)), .78, Math.min(2.6, Math.max(.78, camera[2] * .85)));
      flyTo([...midpoint, fit]);
    }
  };
}
