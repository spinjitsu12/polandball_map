const earthRadiusKm = 6371.0088;
const halfPi = Math.PI / 2;
const degrees = 180 / Math.PI;
const projectionScale = 175;
const projectionCenterX = 500;
const projectionCenterY = 260;
const pacificMeridian = 160;
const borderCache = new WeakMap();

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// Keep these Natural Earth I coefficients aligned with scripts/build-atlas.py.
function horizontalFactor(latitude) {
  const squared = latitude * latitude;
  const fourth = squared * squared;
  return 0.8707 - 0.131979 * squared + fourth * (
    -0.013791 + fourth * (0.003971 * squared - 0.001529 * fourth)
  );
}

function verticalPosition(latitude) {
  const squared = latitude * latitude;
  const fourth = squared * squared;
  return latitude * (1.007226 + squared * (
    0.015085 + fourth * (-0.044475 + 0.028874 * squared - 0.005916 * fourth)
  ));
}

function project(longitude, latitude) {
  return {
    x: projectionCenterX + projectionScale * longitude * horizontalFactor(latitude),
    y: projectionCenterY - projectionScale * verticalPosition(latitude)
  };
}

function unproject({ x, y }) {
  const target = (projectionCenterY - y) / projectionScale;
  let south = -halfPi;
  let north = halfPi;
  // The vertical polynomial is monotonic. Bisection also clamps blank map margins to the poles.
  for (let step = 0; step < 30; step++) {
    const latitude = (south + north) / 2;
    if (verticalPosition(latitude) < target) south = latitude;
    else north = latitude;
  }
  const latitude = (south + north) / 2;
  const longitude = clamp((x - projectionCenterX) / (projectionScale * horizontalFactor(latitude)), -Math.PI, Math.PI);
  return { longitude, latitude };
}

function wrapLongitude(longitude) {
  if (longitude >= -180 && longitude <= 180) return longitude;
  return (((longitude % 360) + 540) % 360) - 180;
}

function geographicCoordinates({ longitude, latitude }, pacific) {
  return [wrapLongitude(longitude * degrees + (pacific ? pacificMeridian : 0)), latitude * degrees];
}

export function unprojectAtlas(point, { pacific = false } = {}) {
  if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return null;
  return geographicCoordinates(unproject(point), pacific);
}

export function projectAtlas(coordinates, { pacific = false } = {}) {
  if (!Array.isArray(coordinates) || !Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) return null;
  const [longitude, latitude] = coordinates;
  return project(wrapLongitude(longitude - (pacific ? pacificMeridian : 0)) / degrees, clamp(latitude, -90, 90) / degrees);
}

function unitVector({ longitude, latitude }) {
  const horizontal = Math.cos(latitude);
  return [horizontal * Math.cos(longitude), horizontal * Math.sin(longitude), Math.sin(latitude)];
}

function angles([x, y, z]) {
  return { longitude: Math.atan2(y, x), latitude: Math.atan2(z, Math.hypot(x, y)) };
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function borderRings(country) {
  if (borderCache.has(country)) return borderCache.get(country);
  const path = typeof country.path === "string" ? country.path : "";
  const rings = [];
  for (const [, coordinates] of path.matchAll(/M([^Z]+)Z/gi)) {
    const pairs = coordinates.trim().split(/\s+/);
    const vertices = [];
    for (const pair of pairs) {
      const [x, y] = pair.split(",").map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) vertices.push(unitVector(unproject({ x, y })));
    }
    if (vertices.length) rings.push(vertices);
  }
  if (!rings.length && Array.isArray(country.anchor) && country.anchor.length === 2 && country.anchor.every(Number.isFinite)) {
    const [x, y] = country.anchor;
    rings.push([unitVector(unproject({ x, y }))]);
  }
  borderCache.set(country, rings);
  return rings;
}

function nearestBorder(origin, rings) {
  let closest;
  let bestCosine = -Infinity;
  function consider(candidate) {
    const cosine = dot(origin, candidate);
    if (cosine > bestCosine) {
      closest = candidate;
      bestCosine = cosine;
    }
  }

  for (const ring of rings) {
    for (const [index, start] of ring.entries()) {
      consider(start);
      const end = ring[(index + 1) % ring.length];
      const normal = cross(start, end);
      const length = Math.hypot(...normal);
      if (length < 1e-12) continue;

      // Project to the great-circle plane, then keep the foot only if it lies on the border segment.
      const axis = normal.map(value => value / length);
      const offset = dot(origin, axis);
      const foot = origin.map((value, i) => value - offset * axis[i]);
      const footLength = Math.hypot(...foot);
      if (footLength < 1e-12) continue;
      if (dot(cross(start, foot), axis) < 0 || dot(cross(foot, end), axis) < 0) continue;
      consider(foot.map(value => value / footLength));
    }
  }
  return closest;
}

function buildRoute(start, finish, angularDistance) {
  const first = angles(start);
  const legs = [[project(first.longitude, first.latitude)]];
  const locations = [first];
  const steps = Math.max(1, Math.ceil(angularDistance / (Math.PI / 45)));
  let previous = start;
  let previousLongitude = first.longitude;
  let axis = cross(start, finish);
  if (Math.hypot(...axis) < 1e-12) {
    // An antipodal route may start in any direction. Pick a stable great-circle plane.
    axis = cross(start, Math.abs(start[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0]);
  }
  const tangent = cross(axis, start);
  const tangentLength = Math.hypot(...tangent);

  for (let step = 1; step <= steps; step++) {
    const travelled = angularDistance * step / steps;
    const next = step === steps ? finish : start.map((value, index) =>
      value * Math.cos(travelled) + tangent[index] / tangentLength * Math.sin(travelled)
    );
    const location = angles(next);
    const { longitude, latitude } = location;
    locations.push(location);
    if (Math.abs(longitude - previousLongitude) > Math.PI) {
      // The map cuts at ±180 relative to its center. Draw two pieces instead of crossing the page.
      const fraction = previous[1] / (previous[1] - next[1]);
      const crossing = previous.map((value, index) => value + fraction * (next[index] - value));
      const seamLatitude = angles(crossing).latitude;
      const seam = Math.sign(previousLongitude) * Math.PI;
      legs.at(-1).push(project(seam, seamLatitude));
      legs.push([project(-seam, seamLatitude)]);
    }
    legs.at(-1).push(project(longitude, latitude));
    previous = next;
    previousLongitude = longitude;
  }
  return { legs, locations };
}

export function distanceToCountry(country, point, { pacific = false } = {}) {
  if (!country || typeof country !== "object" || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return null;
  const landed = unproject(point);
  const start = unitVector(landed);
  const finish = nearestBorder(start, borderRings(country));
  if (!finish) return null;
  const angularDistance = Math.atan2(Math.hypot(...cross(start, finish)), dot(start, finish));
  const { legs, locations } = buildRoute(start, finish, angularDistance);
  const route = locations.map(location => geographicCoordinates(location, pacific));
  const [longitude, latitude] = route[0];
  const [targetLongitude, targetLatitude] = route.at(-1);
  return {
    km: angularDistance * earthRadiusKm,
    origin: legs[0][0],
    destination: legs.at(-1).at(-1),
    path: legs.map(leg => `M${leg.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join("L")}`).join(" "),
    legs,
    route,
    landed: { longitude, latitude },
    target: { longitude: targetLongitude, latitude: targetLatitude }
  };
}

export function pointsForDistance(km) {
  if (!Number.isFinite(km)) return 0;
  return Math.round(1000 * clamp(1 - km / 3000, 0, 1));
}
