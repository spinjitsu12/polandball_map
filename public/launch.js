const svgNamespace = "http://www.w3.org/2000/svg";
const pullThreshold = 7;
const maximumPull = 112;
const mouseMaximumPull = 285;
const splatDuration = 200;
const reboundDuration = 385;
const inkShape = "M-3-14Q1-22 5-14Q7-8 14-11Q23-13 17-5Q11-1 18 4Q26 12 16 11Q9 9 7 16Q4 24-2 16Q-6 8-12 13Q-21 19-19 9Q-17 4-22 2Q-30-3-19-6Q-11-6-13-13Q-17-21-7-17Z";
const drops = [
  [-29, -7, 2.7], [-24, -20, 1.9], [-12, -29, 3.1], [9, -31, 1.7], [23, -21, 2.6],
  [34, -4, 2.15], [24, 12, 3.3], [13, 26, 1.75], [-11, 26, 2.2], [-29, 15, 2.85]
];

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const easeOut = value => 1 - (1 - value) ** 3;
const easeInOut = value => value < .5 ? 2 * value * value : 1 - 2 * (1 - value) ** 2;
const mix = (a, b, time) => a + (b - a) * time;
const degrees = 180 / Math.PI;
const snap = .12;

function svgElement(name, attributes) {
  const node = document.createElementNS(svgNamespace, name);
  for (const key in attributes) node.setAttribute(key, attributes[key]);
  return node;
}

function curveBetween(fromX, fromY, x, y, baseX, baseY, curve = {}) {
  const dx = x - fromX;
  const dy = y - fromY;
  const pullX = baseX - fromX;
  const pullY = baseY - fromY;
  const pulled = Math.hypot(pullX, pullY) > 3;
  const lift = Math.min(56, 16 + Math.abs(dy) * .1);
  curve.fromX = fromX;
  curve.fromY = fromY;
  curve.firstX = fromX + (pulled ? pullX * 1.32 : dx * .22);
  curve.firstY = fromY + (pulled ? pullY * 1.32 : dy * .22 - lift * .45);
  curve.secondX = fromX + dx * .73;
  curve.secondY = fromY + dy * .73 - lift;
  curve.x = x;
  curve.y = y;
  return curve;
}

function sampleCurve(curve, progress, sample) {
  const remaining = 1 - progress;
  const a = remaining ** 3;
  const b = 3 * remaining * remaining * progress;
  const c = 3 * remaining * progress * progress;
  const d = progress ** 3;
  sample.x = curve.fromX * a + curve.firstX * b + curve.secondX * c + curve.x * d;
  sample.y = curve.fromY * a + curve.firstY * b + curve.secondY * c + curve.y * d;
  const first = remaining * remaining;
  const middle = 2 * remaining * progress;
  const last = progress * progress;
  const dx = (curve.firstX - curve.fromX) * first + (curve.secondX - curve.firstX) * middle + (curve.x - curve.secondX) * last;
  const dy = (curve.firstY - curve.fromY) * first + (curve.secondY - curve.firstY) * middle + (curve.y - curve.secondY) * last;
  const length = Math.hypot(dx, dy) || 1;
  sample.dx = dx / length;
  sample.dy = dy / length;
  sample.angle = Math.atan2(dy, dx) * degrees;
}

function drawBall(sprite, x, y, width = 1, height = width, rotation = 0, axis = 0) {
  sprite.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-50%) rotate(${axis}deg) scale(${width},${height}) rotate(${rotation - axis}deg)`;
}

/**
 * Points use client coordinates. resolveTarget returns { playable, correct } and
 * may attach game data that is preserved for onImpact and onFinish.
 * onAim receives the preview point and pointer position, or null when it clears.
 */
export function mountLauncher({ arena, tray, overlay, canAim, resolveTarget, impactOutline, onAim, onCancelAim, onLaunch, onImpact, onFinish, onArmChange, onNotice }) {
  const field = arena.querySelector(".map-stage");
  const art = tray.querySelector("[data-launch-art], .countryball") ?? tray.firstElementChild;
  const fork = arena.querySelector(".launch-fork");
  const cancelDrop = arena.querySelector("[data-cancel-drop]");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const events = new AbortController();
  const listen = (node, name, handler, options) => node.addEventListener(name, handler, { ...options, signal: events.signal });
  overlay.style.pointerEvents = "none";
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("preserveAspectRatio", "none");

  const guide = svgElement("g", { display: "none" });
  const line = svgElement("path", {
    class: "launch-preview", fill: "none", stroke: "var(--launch-ink, #172d63)", "stroke-width": "2.6",
    "stroke-dasharray": "2 8", "stroke-linecap": "round", opacity: ".9"
  });
  const reticle = svgElement("circle", {
    class: "launch-reticle", r: "9", fill: "#fff9eb", "fill-opacity": ".38",
    stroke: "var(--launch-ink, #172d63)", "stroke-width": "2.4"
  });
  const aimPoint = svgElement("circle", {
    class: "launch-reticle-point", r: "2", fill: "#fff9eb",
    stroke: "var(--launch-ink, #172d63)", "stroke-width": "1.2", display: "none"
  });
  guide.append(line, reticle, aimPoint);

  const elastic = svgElement("g", { class: "launch-elastic", display: "none", fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" });
  const band = svgElement("path", { stroke: "var(--launch-band, #5c3549)", "stroke-width": 4.5 });
  const glint = svgElement("path", { stroke: "#ffc785", "stroke-width": 1.25, opacity: .82 });
  elastic.append(band, glint);
  const streak = svgElement("path", { class: "launch-streak", fill: "#fff9ea", display: "none" });

  const splash = svgElement("g", { class: "launch-splash", display: "none" });
  const ring = svgElement("circle", { r: 12, fill: "none", stroke: "#fff9eb", "stroke-width": "2" });
  const puddle = svgElement("path", { d: inkShape, fill: "var(--impact-primary, var(--launch-splash-ink, #4289fb))", stroke: "#fff8e7", "stroke-width": "1.5" });
  const spray = svgElement("g", {});
  for (const [index, [cx, cy, r]] of drops.entries()) {
    spray.append(svgElement("circle", {
      class: "launch-droplet", cx, cy, r, fill: index % 2 ? "var(--impact-secondary, var(--launch-splash-spark, #ffb764))" : "var(--impact-primary, var(--launch-splash-ink, #4289fb))",
      stroke: "#fff8e7", "stroke-width": ".75"
    }));
  }
  splash.append(ring, spray, puddle);
  const definitions = svgElement("defs", {});
  const clip = svgElement("clipPath", { id: "launch-splash-clip" });
  const clipShape = svgElement("path", { "clip-rule": "evenodd" });
  clip.append(clipShape);
  definitions.append(clip);
  const clippedSplash = svgElement("g", { "clip-path": "url(#launch-splash-clip)" });
  clippedSplash.append(splash);
  overlay.append(definitions, guide, elastic, streak, clippedSplash);

  let frameId = null;
  let layout;
  let layoutDirty = true;
  let destroyed = false;
  let armed = false;
  let drag;
  let shot;
  let sprite;
  let artVisibility = "";
  let aimX = null;
  let aimY;
  let aimPointerX;
  let aimPointerY;
  let guideReady;
  let bandOpacity;
  const aimCurve = {};
  const sample = {};
  const held = {};

  setState("idle");
  showCancelDrop(false);

  function setState(state) {
    tray.dataset.launchState = state;
    tray.setAttribute("aria-pressed", String(state === "armed"));
  }

  function setArmed(value) {
    if (armed === value || destroyed) return;
    armed = value;
    setState(value ? "armed" : "idle");
    onArmChange?.(value);
  }

  function measure() {
    const map = field.getBoundingClientRect();
    const layer = overlay.getBoundingClientRect();
    const ball = art.getBoundingClientRect();
    const forkMatrix = fork?.getScreenCTM();
    const ballX = ball.left + ball.width / 2;
    const ballY = ball.top + ball.height / 2;
    layout = {
      left: layer.left,
      top: layer.top,
      fieldLeft: map.left,
      fieldRight: map.right,
      fieldTop: map.top,
      fieldBottom: map.bottom,
      ballX,
      ballY,
      ballSize: art.offsetWidth || ball.width,
      leftForkX: forkMatrix ? 18 * forkMatrix.a + 17 * forkMatrix.c + forkMatrix.e : ballX - ball.width * .42,
      leftForkY: forkMatrix ? 18 * forkMatrix.b + 17 * forkMatrix.d + forkMatrix.f : ballY,
      rightForkX: forkMatrix ? 61 * forkMatrix.a + 17 * forkMatrix.c + forkMatrix.e : ballX + ball.width * .42,
      rightForkY: forkMatrix ? 61 * forkMatrix.b + 17 * forkMatrix.d + forkMatrix.f : ballY,
      cancelRadius: cancelDrop && !cancelDrop.hidden ? cancelDrop.offsetWidth / 2 : 0,
      viewportWidth: document.documentElement.clientWidth,
      viewportHeight: document.documentElement.clientHeight
    };
    const viewBox = `0 0 ${Math.max(1, layer.width)} ${Math.max(1, layer.height)}`;
    if (overlay.getAttribute("viewBox") !== viewBox) overlay.setAttribute("viewBox", viewBox);
    if (layout.cancelRadius) positionCancelDrop();
    layoutDirty = false;
  }

  function makeSprite() {
    if (sprite) return sprite;
    sprite = document.createElement("div");
    sprite.className = "launch-projectile";
    sprite.setAttribute("aria-hidden", "true");
    sprite.style.cssText = "position:fixed;inset:0 auto auto 0;z-index:50;pointer-events:none;line-height:0;will-change:transform,opacity;backface-visibility:hidden";
    const representation = art.cloneNode(true);
    representation.removeAttribute("id");
    representation.style.setProperty("--size", `${layout.ballSize}px`);
    representation.style.margin = "0";
    sprite.append(representation);
    document.body.append(sprite);
    artVisibility = art.style.visibility;
    art.style.visibility = "hidden";
    return sprite;
  }

  function clearSprite() {
    if (!sprite) return;
    sprite.remove();
    sprite = null;
    art.style.visibility = artVisibility;
  }

  function schedule() {
    if (frameId === null && !destroyed) frameId = requestAnimationFrame(render);
  }

  function queueMeasure() {
    layoutDirty = true;
    if (drag?.moved || shot) schedule();
  }

  function touchDestination(pointer) {
    const dx = pointer.x - pointer.originX;
    const dy = pointer.y - pointer.originY;
    const visibleLeft = Math.max(layout.fieldLeft, 0);
    const visibleRight = Math.min(layout.fieldRight, layout.viewportWidth);
    const visibleTop = Math.max(layout.fieldTop, 0);
    const visibleBottom = Math.min(layout.fieldBottom, layout.viewportHeight);
    const left = clamp(pointer.originX - 4, 8, maximumPull);
    const right = clamp(layout.viewportWidth - pointer.originX - 4, 8, maximumPull);
    const down = clamp(layout.viewportHeight - pointer.originY - 4, 8, maximumPull);
    const up = clamp(pointer.originY - 4, 8, maximumPull);
    pointer.fromX = layout.ballX + clamp(dx, -left, right);
    pointer.fromY = layout.ballY + clamp(dy, -up, down);

    if (layout.ballY >= visibleTop && layout.ballY < visibleBottom) {
      // Let the aim start close to the ball just beyond the cancel ring.
      const originX = layout.cancelRadius ? layout.ballX : pointer.originX;
      const originY = layout.cancelRadius ? layout.ballY : pointer.originY;
      const pullX = pointer.x - originX;
      const pullY = pointer.y - originY;
      const deadZone = Math.max(pointer.threshold, layout.cancelRadius);
      const active = 1 - deadZone / Math.max(Math.hypot(pullX, pullY), deadZone);
      const xRange = clamp(pullX < 0 ? originX - 4 : layout.viewportWidth - originX - 4, 8, maximumPull);
      const yRange = clamp(pullY < 0 ? originY - 4 : layout.viewportHeight - originY - 4, 8, maximumPull);
      const aimX = clamp(Math.abs(pullX) * active / Math.max(1, xRange - deadZone), 0, 1);
      const aimY = clamp(Math.abs(pullY) * active / Math.max(1, yRange - deadZone), 0, 1);
      pointer.targetX = mix(layout.ballX, pullX < 0 ? visibleRight - 2 : visibleLeft + 2, aimX);
      pointer.targetY = mix(layout.ballY, pullY < 0 ? visibleBottom - 2 : visibleTop + 2, aimY);
      return;
    }

    const gainX = dx >= 0
      ? Math.max(3.25, (layout.ballX - visibleLeft + 3) / right)
      : Math.max(3.25, (visibleRight - layout.ballX + 3) / left);
    const gainY = dy >= 0
      ? Math.max(4.5, (layout.ballY - visibleTop + 3) / down)
      : Math.max(4.5, (visibleBottom - layout.ballY + 3) / up);
    pointer.targetX = layout.ballX - clamp(dx, -left, right) * gainX;
    pointer.targetY = layout.ballY - clamp(dy, -up, down) * gainY;
    if (dy >= 0 && layout.ballY >= visibleBottom && (layout.ballY - visibleBottom) / gainY < pointer.threshold) {
      // A short screen needs the full map range after the tap/drag threshold.
      const travel = (clamp(dy, 0, down) - pointer.threshold) / (down - pointer.threshold);
      pointer.targetY = visibleBottom - travel * (visibleBottom - visibleTop + 3);
    }
  }

  function pullDestination(pointer) {
    pointer.limbLimited = false;
    if (pointer.type !== "mouse") {
      touchDestination(pointer);
      return;
    }

    const dx = pointer.x - pointer.originX;
    const dy = pointer.y - pointer.originY;
    const left = Math.max(layout.fieldLeft, 0) + 2;
    const right = Math.min(layout.fieldRight, layout.viewportWidth) - 2;
    const top = Math.max(layout.fieldTop, 0) + 2;
    const bottom = Math.min(layout.fieldBottom, layout.viewportHeight) - 2;
    const xRange = clamp(dx < 0 ? pointer.originX - 4 : layout.viewportWidth - pointer.originX - 4, 8, mouseMaximumPull);
    const yRange = clamp(dy < 0 ? pointer.originY - 4 : layout.viewportHeight - pointer.originY - 4, 8, mouseMaximumPull);
    pointer.fromX = layout.ballX + clamp(dx, -xRange, xRange);
    pointer.fromY = layout.ballY + clamp(dy, -yRange, yRange);

    // Give small adjustments more room while keeping the ends of each pull range predictable.
    const distance = Math.hypot(dx, dy);
    const active = 1 - pointer.threshold / Math.max(distance, pointer.threshold);
    const pullX = clamp(Math.abs(dx) * active / (xRange - pointer.threshold), 0, 1);
    const pullY = clamp(Math.abs(dy) * active / (yRange - pointer.threshold), 0, 1);
    const aimX = pullX * (.55 + .45 * pullX);
    const aimY = pullY * (.55 + .45 * pullY);
    const x = mix(clamp(layout.ballX, left, right), dx < 0 ? right : left, aimX);
    const y = mix(clamp(layout.ballY, top, bottom), dy < 0 ? bottom : top, aimY);
    pointer.targetX = x;
    pointer.targetY = y;
    if (!canAim || canAim(x, y)) return;

    // The globe is a disc clipped by the map viewport. Stay on its visible edge instead of overshooting it.
    pointer.limbLimited = true;
    const centerX = (left + right) / 2;
    const centerY = (top + bottom) / 2;
    if (!canAim(centerX, centerY)) return;
    let inside = 0, outside = 1;
    for (let i = 0; i < 12; i++) {
      const fraction = (inside + outside) / 2;
      if (canAim(mix(centerX, x, fraction), mix(centerY, y, fraction))) inside = fraction;
      else outside = fraction;
    }
    pointer.targetX = mix(centerX, x, inside);
    pointer.targetY = mix(centerY, y, inside);
  }

  function inField(x, y) {
    return x >= layout.fieldLeft && x <= layout.fieldRight && y >= layout.fieldTop && y <= layout.fieldBottom;
  }

  function drawBand(x, y, opacity = 1) {
    const { left, top, leftForkX, leftForkY, rightForkX, rightForkY } = layout;
    const geometry = `M${leftForkX - left},${leftForkY - top} L${x - left},${y - top} ${rightForkX - left},${rightForkY - top}`;
    band.setAttribute("d", geometry);
    glint.setAttribute("d", geometry);
    if (opacity !== bandOpacity) {
      bandOpacity = opacity;
      elastic.setAttribute("opacity", opacity);
    }
    elastic.removeAttribute("display");
  }

  function pullPose(x, y, pose) {
    const offsetX = x - layout.ballX;
    const tension = clamp(Math.hypot(offsetX, y - layout.ballY) / 75, 0, 1);
    pose.width = 1 + tension * .045;
    pose.height = 1 - tension * .075;
    pose.angle = clamp(offsetX * .29, -23, 23);
  }

  function atRest(pointer) {
    return Math.hypot(pointer.x - pointer.originX, pointer.y - pointer.originY) < pointer.threshold;
  }

  function positionCancelDrop() {
    cancelDrop.style.setProperty("--cancel-x", `${layout.ballX - layout.left}px`);
    cancelDrop.style.setProperty("--cancel-y", `${layout.ballY - layout.top}px`);
  }

  function showCancelDrop(show) {
    if (!cancelDrop) return;
    cancelDrop.hidden = !show;
    if (show) {
      cancelDrop.dataset.input = drag.type === "mouse" ? "mouse" : "touch";
      layout.cancelRadius = cancelDrop.offsetWidth / 2;
      positionCancelDrop();
    } else {
      if (layout) layout.cancelRadius = 0;
      delete cancelDrop.dataset.hovered;
      delete cancelDrop.dataset.input;
    }
  }

  function inCancelDrop(pointer) {
    return pointer.moved && layout.cancelRadius > 0
      && Math.hypot(pointer.x - layout.ballX, pointer.y - layout.ballY) <= layout.cancelRadius;
  }

  function reportAim(x, y) {
    const pointerX = x === null ? undefined : drag?.x;
    const pointerY = x === null ? undefined : drag?.y;
    if (!onAim || (x === aimX && y === aimY && pointerX === aimPointerX && pointerY === aimPointerY)) return;
    aimX = x;
    aimY = y;
    aimPointerX = pointerX;
    aimPointerY = pointerY;
    if (x === null) onAim(null);
    else onAim(x, y, pointerX, pointerY);
  }

  function hideGuide() {
    guide.setAttribute("display", "none");
    reportAim(null);
  }

  function hideAim() {
    hideGuide();
    elastic.setAttribute("display", "none");
    clearSprite();
  }

  function drawAim() {
    const overCancel = inCancelDrop(drag);
    if (overCancel) {
      if (!cancelDrop.dataset.hovered) cancelDrop.dataset.hovered = "true";
      const x = layout.ballX + drag.x - drag.originX;
      const y = layout.ballY + drag.y - drag.originY;
      pullPose(x, y, held);
      const ball = makeSprite();
      ball.style.opacity = ".38";
      drawBall(ball, x, y, held.width, held.height, held.angle);
      drawBand(x, y + 3);
      hideGuide();
      return;
    }
    if (cancelDrop) delete cancelDrop.dataset.hovered;
    if (atRest(drag)) {
      hideAim();
      return;
    }
    pullDestination(drag);
    const { left, top, ballX, ballY } = layout;
    const path = curveBetween(drag.fromX, drag.fromY, drag.targetX, drag.targetY, ballX, ballY, aimCurve);
    const ready = inField(path.x, path.y) && (canAim?.(path.x, path.y) ?? true);
    pullPose(path.fromX, path.fromY, held);
    const ball = makeSprite();
    if (ball.style.opacity) ball.style.opacity = "";
    drawBall(ball, path.fromX, path.fromY, held.width, held.height, held.angle);
    drawBand(path.fromX, path.fromY + 3);
    line.setAttribute("d", `M${path.fromX - left},${path.fromY - top} C${path.firstX - left},${path.firstY - top} ${path.secondX - left},${path.secondY - top} ${path.x - left},${path.y - top}`);
    reticle.setAttribute("cx", path.x - left);
    reticle.setAttribute("cy", path.y - top);
    if (ready !== guideReady) {
      guideReady = ready;
      reticle.setAttribute("data-ready", String(ready));
      guide.setAttribute("opacity", ready ? "1" : ".48");
    }
    if (drag.type === "mouse") {
      aimPoint.setAttribute("cx", path.x - left);
      aimPoint.setAttribute("cy", path.y - top);
      aimPoint.removeAttribute("display");
    } else aimPoint.setAttribute("display", "none");
    guide.removeAttribute("display");
    if (ready) reportAim(path.x, path.y);
    else reportAim(null);
  }

  function drawStreak(time) {
    const opacity = clamp((time - .1) * 4, 0, .82) * (1 - time ** 3);
    if (opacity <= 0) {
      streak.setAttribute("display", "none");
      return;
    }
    const { ballSize, left, top } = layout;
    const { dx, dy } = sample;
    const x = sample.x - left - dx * ballSize * .28;
    const y = sample.y - top - dy * ballSize * .28;
    const length = ballSize * (1.08 + time * .49);
    const halfWidth = ballSize * .1;
    const endX = x - dx * length, endY = y - dy * length;
    const midX = mix(x, endX, .64), midY = mix(y, endY, .64);
    streak.setAttribute("d", `M${x - dy * halfWidth},${y + dx * halfWidth} Q${midX - dy * halfWidth * .48},${midY + dx * halfWidth * .48} ${endX},${endY} Q${midX + dy * halfWidth * .27},${midY - dx * halfWidth * .27} ${x + dy * halfWidth},${y - dx * halfWidth} Z`);
    streak.setAttribute("opacity", opacity);
    streak.removeAttribute("display");
  }

  function drawFlight(current, time) {
    // Start from rest, then move at full speed once the released band has snapped.
    const travel = (time < snap ? time * time / (2 * snap) : time - snap / 2) / (1 - snap / 2);
    sampleCurve(current.outgoing, travel, sample);
    if (current.noMotion) {
      elastic.setAttribute("display", "none");
      drawBall(sprite, sample.x, sample.y, current.held.width, current.held.height, current.held.angle);
      return;
    }
    const lift = easeOut(clamp(time / .28, 0, 1));
    const contact = current.contact;
    contact.width = mix(current.held.width, 1.23 - .19 * time ** 5, lift);
    contact.height = mix(current.held.height, .87 - .04 * time, lift);
    contact.angle = current.held.angle + current.spin * (time * time * (3 - 2 * time));
    contact.axis = sample.angle;
    drawBall(sprite, sample.x, sample.y, contact.width, contact.height, contact.angle, contact.axis * lift);
    const pullEnd = current.bandRelease;
    if (pullEnd && travel < pullEnd) {
      drawBand(sample.x, sample.y + 3);
    } else if (pullEnd && travel < pullEnd + .19) {
      const recoil = (travel - pullEnd) / .19;
      const snapback = Math.sin(recoil * Math.PI * 2) * (1 - recoil) * 15;
      drawBand(layout.ballX + sample.dx * snapback, layout.ballY + sample.dy * snapback, 1 - recoil * .84);
    } else elastic.setAttribute("display", "none");
    drawStreak(time);
  }

  function fitSplat(id) {
    const outline = impactOutline?.(id);
    if (!outline) {
      splash.setAttribute("display", "none");
      return;
    }
    clipShape.setAttribute("d", outline.d);
    clipShape.setAttribute("transform", `translate(${outline.x - layout.left} ${outline.y - layout.top}) scale(${outline.scaleX} ${outline.scaleY})`);
    splash.removeAttribute("display");
  }

  function drawSplat(elapsed) {
    const t = clamp(elapsed / splatDuration, 0, 1);
    const squeeze = easeOut(Math.min(1, t * 6.1));
    const { contact } = shot;
    const badgeScale = .25 + easeOut(Math.min(1, t * 3.2)) * 1.12 - t * .31;
    splash.setAttribute("transform", `translate(${shot.point.x - layout.left} ${shot.point.y - layout.top})`);
    puddle.setAttribute("transform", `scale(${badgeScale * (1.34 - t * .21)},${badgeScale * (.55 + t * .32)})`);
    puddle.setAttribute("opacity", Math.max(0, 1 - t * 1.35));
    spray.setAttribute("transform", `scale(${.2 + easeOut(t) * 1.22}) translate(0 ${t * t * 9})`);
    spray.setAttribute("opacity", Math.max(0, 1 - t * 1.06));
    ring.setAttribute("transform", `scale(${.55 + t * 2.65})`);
    ring.setAttribute("opacity", Math.max(0, .85 - t * 1.55));
    drawBall(sprite, shot.point.x, shot.point.y, mix(contact.width, 1.62, squeeze),
      mix(contact.height, .23, squeeze), mix(contact.angle, contact.angle * .2, squeeze), mix(contact.axis, 0, squeeze));
    sprite.style.opacity = 1 - clamp((t - .035) * 4.5, 0, 1);
  }

  function render(now) {
    frameId = null;
    if (destroyed) return;
    if (layoutDirty) {
      measure();
      if (shot?.impactAt != null && shot.result.correct && !shot.noMotion) fitSplat(shot.result.id);
    }

    if (drag?.moved) {
      drawAim();
      return;
    }
    if (!shot) return;
    const current = shot;
    const elapsed = Math.max(0, now - current.started);
    if (current.impactAt === null) {
      const t = clamp(elapsed / current.duration, 0, 1);
      drawFlight(current, t);
      if (t === 1) {
        current.impactAt = now;
        streak.setAttribute("display", "none");
        elastic.setAttribute("display", "none");
        onImpact?.(current.result, current.point);
        if (shot !== current || destroyed) return;
        if (current.noMotion) {
          finish(current);
          return;
        }
        if (current.result.correct) {
          const palette = current.result.palette;
          if (palette?.[0]) splash.style.setProperty("--impact-primary", palette[0]);
          if (palette?.[1]) splash.style.setProperty("--impact-secondary", palette[1]);
          fitSplat(current.result.id);
          drawSplat(0);
        }
      }
    } else {
      const afterImpact = now - current.impactAt;
      if (current.result.correct) {
        drawSplat(afterImpact);
        if (afterImpact >= splatDuration) {
          finish(current);
          return;
        }
      } else {
        const t = clamp(afterImpact / reboundDuration, 0, 1);
        const progress = easeInOut(clamp((t - .06) / .82, 0, 1));
        const { contact } = current;
        const bounce = Math.sin(Math.min(1, t * 5.3) * Math.PI);
        const settle = easeOut(clamp(t * 4, 0, 1));
        sampleCurve(current.returning, progress, sample);
        drawBall(sprite, sample.x, sample.y, mix(contact.width, 1, settle) + bounce * .24,
          mix(contact.height, 1, settle) - bounce * .37,
          contact.angle * (1 - progress) + current.spin * 1.7 * Math.sin(progress * Math.PI),
          mix(contact.axis, 0, settle));
        if (t === 1) {
          finish(current);
          return;
        }
      }
    }
    schedule();
  }

  function finish(current) {
    shot = null;
    splash.setAttribute("display", "none");
    splash.style.removeProperty("--impact-primary");
    splash.style.removeProperty("--impact-secondary");
    clearSprite();
    setState("idle");
    onFinish?.(current.result, current.point);
  }

  function launch(x, y, fromX, fromY, pointerType) {
    if (destroyed || shot || drag || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (!layout || layoutDirty) measure();
    const point = { x, y };
    const result = inField(x, y) && resolveTarget(point);
    if (destroyed) return false;
    if (!result?.playable) {
      elastic.setAttribute("display", "none");
      clearSprite();
      setState(armed ? "armed" : "idle");
      onCancelAim?.();
      onNotice?.("Aim the dotted ring inside the map.");
      return false;
    }

    const noMotion = reducedMotion.matches;
    const body = makeSprite();
    body.style.opacity = "1";
    const { ballX, ballY } = layout;
    const distance = Math.hypot(x - fromX, y - fromY);
    const pullDistance = Math.hypot(ballX - fromX, ballY - fromY);
    const initialPose = {};
    pullPose(fromX, fromY, initialPose);
    shot = {
      point,
      result,
      noMotion,
      started: performance.now(),
      duration: noMotion ? 55 : pointerType === "mouse"
        ? clamp(135 + distance * .11, 150, 225)
        : clamp(166 + distance * .125, 184, 245),
      impactAt: null,
      held: initialPose,
      contact: {},
      spin: (x < ballX ? -1 : 1) * clamp(36 + distance * .08, 47, 82),
      bandRelease: pullDistance > 3 ? clamp(pullDistance / distance, .06, .22) : 0,
      outgoing: curveBetween(fromX, fromY, x, y, ballX, ballY),
      returning: {
        fromX: x,
        fromY: y,
        firstX: x + (x < ballX ? -52 : 52),
        firstY: y - Math.min(66, Math.max(29, distance * .25)),
        secondX: mix(x, ballX, .76),
        secondY: mix(y, ballY, .7),
        x: ballX,
        y: ballY
      }
    };
    drawFlight(shot, 0);
    setArmed(false);
    setState("flight");
    onLaunch?.(result, point);
    schedule();
    return true;
  }

  function resetDrag(pointerId) {
    drag = null;
    showCancelDrop(false);
    if (tray.hasPointerCapture(pointerId)) tray.releasePointerCapture(pointerId);
    hideGuide();
  }

  listen(tray, "pointerdown", event => {
    if (destroyed || shot || drag || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    measure();
    drag = {
      id: event.pointerId, type: event.pointerType, originX: event.clientX, originY: event.clientY, x: event.clientX, y: event.clientY,
      threshold: clamp((layout.viewportHeight - event.clientY) * .18, 3, pullThreshold), moved: false
    };
    tray.setPointerCapture(event.pointerId);
  });

  function track(event) {
    if (drag?.id !== event.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.moved && (drag.x - drag.originX) ** 2 + (drag.y - drag.originY) ** 2 >= drag.threshold ** 2) {
      drag.moved = true;
      setArmed(false);
      setState("pulling");
      showCancelDrop(true);
    }
  }

  listen(tray, "pointermove", event => {
    track(event);
    if (drag?.id === event.pointerId && drag.moved) schedule();
  });

  listen(tray, "pointerup", event => {
    if (drag?.id !== event.pointerId) return;
    track(event);
    const pointer = drag;
    if (layoutDirty) measure();
    if (pointer.moved && (atRest(pointer) || inCancelDrop(pointer))) {
      cancelPull();
      return;
    }
    if (pointer.moved) pullDestination(pointer);
    resetDrag(event.pointerId);
    if (!pointer.moved) {
      setArmed(!armed);
      return;
    }
    launch(pointer.targetX, pointer.targetY, pointer.fromX, pointer.fromY, pointer.type);
  });

  function cancelPull() {
    if (!drag) return;
    resetDrag(drag.id);
    hideAim();
    setState(armed ? "armed" : "idle");
    onCancelAim?.();
  }

  function cancelPointer(event) {
    if (drag?.id === event.pointerId) cancelPull();
  }

  listen(tray, "pointercancel", cancelPointer);
  listen(tray, "lostpointercapture", cancelPointer);
  listen(window, "keydown", event => {
    if (event.key !== "Escape" || !drag) return;
    event.preventDefault();
    cancelPull();
  });
  listen(window, "contextmenu", event => {
    if (drag?.type !== "mouse" || !drag.moved) return;
    event.preventDefault();
    cancelPull();
  }, { capture: true });
  listen(tray, "dragstart", event => event.preventDefault());
  listen(tray, "click", event => {
    if (event.detail === 0 && !shot && !drag) setArmed(!armed);
  });
  listen(window, "resize", queueMeasure);
  listen(window, "scroll", queueMeasure, { passive: true, capture: true });

  const observer = new ResizeObserver(queueMeasure);
  observer.observe(arena);

  return {
    arm() {
      if (!shot && !drag) setArmed(true);
    },
    disarm() {
      setArmed(false);
      cancelPull();
    },
    isArmed: () => armed,
    isBusy: () => Boolean(shot || drag),
    refreshAim() {
      if (destroyed || !drag?.moved) return;
      if (!layoutDirty && frameId === null && !drag.limbLimited && aimX !== null && (canAim?.(aimX, aimY) ?? true)) {
        // A camera change can change the country under a stationary reticle without moving the guide.
        onAim?.(aimX, aimY, drag.x, drag.y);
        return;
      }
      if (aimX !== null) aimX = undefined;
      if (frameId !== null) cancelAnimationFrame(frameId);
      render(performance.now());
    },
    shoot(x, y, { direct = false } = {}) {
      if ((!direct && !armed) || destroyed || shot || drag) return false;
      if (!layout || layoutDirty) measure();
      return launch(x, y, layout.ballX, layout.ballY);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      events.abort();
      observer.disconnect();
      if (frameId !== null) cancelAnimationFrame(frameId);
      if (drag) resetDrag(drag.id);
      shot = null;
      clearSprite();
      guide.remove();
      elastic.remove();
      streak.remove();
      clippedSplash.remove();
      definitions.remove();
      setState("idle");
    }
  };
}
