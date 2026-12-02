"use strict";

const globeCentres = {
  Africa: [22, 4], Asia: [92, 28], Europe: [20, 51],
  "North America": [-98, 36], "South America": [-62, -20], Oceania: [157, -20],
};
const globeShape = { type: "Sphere" };
let cachedGlobeData;

function ringsFromPath(path, unproject) {
  const shapes = [];
  for (const segment of path.split("M").slice(1)) {
    const ring = segment.slice(0, -1).split(" ").map(pair => pair.split(",").map(Number));
    const area = ring.reduce((sum, point, index) => {
      const after = ring[(index + 1) % ring.length];
      return sum + point[0] * after[1] - point[1] * after[0];
    }, 0);
    const coordinates = ring.map(unproject);
    coordinates.push(coordinates[0]);
    // Holes in the atlas follow their outer ring and have opposite winding.
    if (area >= 0 || shapes.length === 0) shapes.push([coordinates]);
    else shapes[shapes.length - 1].push(coordinates);
  }
  return { type: "MultiPolygon", coordinates: shapes };
}

function prepareGlobe(atlas) {
  if (cachedGlobeData) return cachedGlobeData;

  const projection = d3.geoNaturalEarth1().scale(175).translate([500, 260]);
  const unproject = point => projection.invert(point);
  const countries = atlas.countries.map(country => ({
    ...country,
    location: unproject(country.anchor),
    geometry: ringsFromPath(country.path, unproject),
  }));
  const land = {
    type: "GeometryCollection",
    geometries: countries.map(country => country.geometry),
  };
  const context = {
    type: "GeometryCollection",
    geometries: atlas.context.map(country => ringsFromPath(country.path, unproject)),
  };
  cachedGlobeData = { countries, land, context };
  return cachedGlobeData;
}

function mountGlobe({ atlas, target, answer, impact, tutorial, focusIds, onDrop }) {
  const surface = document.querySelector("#globe");
  const tray = document.querySelector("#launch-ball");
  const controls = document.querySelector(".globe-tools");
  const stage = surface.parentElement;
  const instruction = document.querySelector(".launch-help");
  const tutorialStep = document.querySelector(".tutorial-step");
  const { countries, land, context: extraLand } = prepareGlobe(atlas);
  const goal = countries.find(country => country.id === target.id);
  const focus = focusIds?.length > 0
    ? focusIds.map(id => countries.find(country => country.id === id).location)
    : null;
  const focusCentre = focus && d3.geoCentroid({ type: "MultiPoint", coordinates: focus });
  const spread = focus && Math.max(...focus.map(location => d3.geoDistance(focusCentre, location)));
  const start = impact?.centre ?? (answer ? goal.location : (focusCentre || globeCentres[target.region]));
  const projection = d3.geoOrthographic().clipAngle(90).precision(0.55);
  const draw = d3.geoPath(projection);
  const graticule = d3.geoGraticule().step([20, 20])();
  const clamp = (number, min, max) => Math.min(max, Math.max(min, number));
  const density = Math.min(2.5, window.devicePixelRatio || 1);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let centre = [...start];
  let zoom = impact?.zoom ?? (answer ? (goal.marker ? 1.45 : 1) : focus ? clamp(.67 / Math.sin(Math.max(spread, .14)), 1, 3.1) : 1);
  let result = answer;
  let tutorialMoved = false;
  let tutorialAimed = false;
  let size;
  let needsPaint = true;
  let scene;
  let context;
  let texture;
  let globeImage;
  let spin;
  let carried;
  let armed = false;
  let launchLocked = false;
  let projectile;
  let flight;
  let activeImpact;
  let disposed = false;
  const flag = loadImpactFlag(flagPath(goal.id), schedule);

  function schedule() {
    needsPaint = true;
  }

  function resize() {
    if (!scene) return;
    const bounds = surface.getBoundingClientRect();
    const width = Math.round(bounds.width);
    const height = Math.round(bounds.height);
    if (!width || !height) return;
    size = { width, height, radius: Math.min(width, height) * .47 };
    const pixelWidth = Math.round(width * density);
    const pixelHeight = Math.round(height * density);
    scene.scale.resize(pixelWidth, pixelHeight);
    texture.setSize(pixelWidth, pixelHeight);
    context.setTransform(density, 0, 0, density, 0, 0);
    globeImage.setDisplaySize(pixelWidth, pixelHeight);
    schedule();
  }

  function visible(coordinates) {
    return d3.geoDistance(centre, coordinates) < Math.PI / 2;
  }

  function colourShape(feature, fill, stroke, width = .85) {
    context.beginPath();
    draw(feature);
    if (fill) {
      context.fillStyle = fill;
      context.fill();
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = width;
      context.stroke();
    }
  }

  function paint() {
    needsPaint = false;
    if (!size?.width) return;
    const { width, height, radius } = size;
    const midX = width / 2;
    const midY = height / 2;
    const cameraRadius = radius * zoom;
    projection.rotate([-centre[0], -centre[1]]).scale(cameraRadius).translate([midX, midY]);
    context.clearRect(0, 0, width, height);
    context.lineJoin = "round";
    const ocean = context.createRadialGradient(midX - cameraRadius * .25, midY - cameraRadius * .42,
      cameraRadius * .04, midX, midY, cameraRadius * 1.11);
    ocean.addColorStop(0, "#534280");
    ocean.addColorStop(.75, "#2a2349");
    ocean.addColorStop(1, "#18152e");
    colourShape(globeShape, ocean, "#b795b9", 1.55);
    colourShape(graticule, null, "#d6aace3d", .8);
    colourShape(extraLand, "#806786", "#dbaaac55", .72);
    colourShape(land, "#9c7a97", "#4f3c62", .9);

    const painted = activeImpact || result === goal.id;
    const highlight = !painted && (result || tutorial);
    if (highlight) colourShape(goal.geometry, tutorial && !result ? "#ffd095" : null, "#ffdcb1", 1.4);
    for (const country of countries) {
      if (painted && country === goal) continue;
      if ((!country.marker && (!highlight || country !== goal)) || !visible(country.location)) continue;
      const [x, y] = projection(country.location);
      context.beginPath();
      context.arc(x, y, highlight && country === goal ? 5.6 : 2.15, 0, Math.PI * 2);
      context.fillStyle = highlight && country === goal ? "#ffd39b" : "#efc2b9";
      context.fill();
      context.strokeStyle = "#231733";
      context.lineWidth = .65;
      context.stroke();
    }

    if (painted) {
      paintCountryFlag({ context, projection, draw, country: goal, flag, impact: activeImpact, visible });
    }
    if (activeImpact && visible(activeImpact.position)) {
      const [x, y] = projection(activeImpact.position);
      drawFlagSplat(context, x, y, activeImpact.time, flag.colours);
    }

    if (highlight && visible(goal.location)) {
      const [x, y] = projection(goal.location);
      context.beginPath();
      context.arc(x, y, 11.5, 0, Math.PI * 2);
      context.strokeStyle = "#ffdcb1";
      context.lineWidth = 1.4;
      context.stroke();
    }

    if (document.activeElement === surface || armed) {
      context.beginPath();
      context.moveTo(midX - 8, midY);
      context.lineTo(midX + 8, midY);
      context.moveTo(midX, midY - 8);
      context.lineTo(midX, midY + 8);
      context.strokeStyle = "#fff0d8";
      context.lineWidth = 1.4;
      context.stroke();
    }
  }

  function setZoom(value) {
    zoom = clamp(value, .8, 3.8);
    schedule();
  }

  function rotate(dx, dy) {
    const sensitivity = 65 / Math.max(size.radius * zoom, 1);
    centre[0] = ((centre[0] - dx * sensitivity + 540) % 360) - 180;
    centre[1] = clamp(centre[1] + dy * sensitivity, -87, 87);
    if (tutorialStep && !tutorialMoved && !tutorialAimed) {
      tutorialStep.textContent = "Good. Pull the flagball down and watch where the dots lead.";
      tutorialMoved = true;
    }
    schedule();
  }

  function disarm() {
    armed = false;
    tray?.setAttribute("aria-pressed", "false");
    stage.classList.remove("armed");
    schedule();
  }

  function landingPoint(clientX, clientY) {
    const bounds = surface.getBoundingClientRect();
    if (!size) return null;
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;
    if (x < 0 || y < 0 || x > size.width || y > size.height ||
        Math.hypot(x - size.width / 2, y - size.height / 2) > size.radius * zoom) return null;
    return [x, y];
  }

  function landAt(clientX, clientY, startX, startY) {
    if (launchLocked || result) return false;
    const point = landingPoint(clientX, clientY);
    if (!point) return false;

    projection.rotate([-centre[0], -centre[1]]).scale(size.radius * zoom)
      .translate([size.width / 2, size.height / 2]);
    const [x, y] = point;
    const coordinates = projection.invert([x, y]);
    const found = countries.find(country => d3.geoContains(country.geometry, coordinates));
    const nearMarks = goal.marker ? countries.filter(country => country.marker && visible(country.location))
      .map(country => {
        const [px, py] = projection(country.location);
        return [country, Math.hypot(px - x, py - y)];
      }).sort((a, b) => a[1] - b[1]) : [];
    const mark = nearMarks[0]?.[0] === goal && nearMarks[0][1] < 13 ? goal : null;
    const country = found?.id === goal.id ? found : mark ?? found;
    const correct = country?.id === goal.id;

    launchLocked = true;
    disarm();
    const launchBounds = tray.getBoundingClientRect();
    const launcher = new Phaser.Math.Vector2(launchBounds.left + launchBounds.width / 2, launchBounds.top + launchBounds.height / 2);
    const fromX = startX ?? launcher.x;
    const fromY = startY ?? launcher.y;
    projectile = document.createElement("div");
    projectile.className = "launch-impact";
    projectile.style.left = clientX + "px";
    projectile.style.top = clientY + "px";
    projectile.setAttribute("aria-hidden", "true");
    projectile.innerHTML = tray.querySelector(".ball").outerHTML;
    document.body.append(projectile);
    tray.classList.add("spent");
    const start = new Phaser.Math.Vector2(fromX, fromY);
    const end = new Phaser.Math.Vector2(clientX, clientY);
    const middle = new Phaser.Math.Vector2((fromX + clientX) / 2 + (clientX - fromX) * .045, (fromY + clientY) / 2 - 43);
    const path = new Phaser.Curves.QuadraticBezier(start, middle, end);
    positionBall(start, 1, 1);
    flight = scene.tweens.addCounter({
      from: 0,
      to: 1,
      duration: reducedMotion ? 50 : 235,
      ease: "Sine.easeIn",
      onUpdate(tween) {
        const time = tween.getValue();
        positionBall(path.getPoint(time), 1 - time * .18, 1 - time * .15, time * 24);
      },
      onComplete() {
        if (reducedMotion) finish();
        else if (correct) splat();
        else rebound();
      },
    });

    function positionBall(point, width, height, rotation = 0) {
      projectile.style.transform = `translate(${point.x - clientX}px, ${point.y - clientY}px) translate(-50%, -50%) scale(${width}, ${height}) rotate(${rotation}deg)`;
    }

    function finish() {
      projectile.remove();
      result = country?.id ?? "ocean";
      activeImpact = null;
      launchLocked = false;
      if (!correct) {
        centre = [...goal.location];
        zoom = goal.marker ? 1.45 : 1;
      }
      schedule();
      onDrop(result, correct ? { centre: [...centre], zoom } : null);
    }

    function splat() {
      activeImpact = { position: coordinates, time: 0, reveal: 0 };
      positionBall(end, 1.42, .42);
      schedule();
      flight = scene.tweens.addCounter({
        from: 0,
        to: 1,
        duration: 305,
        onUpdate(tween) {
          const time = tween.getValue();
          activeImpact.time = time;
          activeImpact.reveal = Phaser.Math.Easing.Quadratic.Out(Math.min(1, time * 1.07));
          positionBall(end, 1.42 + .45 * time, Math.max(.17, .42 - time * .8));
          projectile.style.opacity = Math.max(0, 1 - time * 4.5);
          schedule();
        },
        onComplete: finish,
      });
    }

    function rebound() {
      const arc = new Phaser.Math.Vector2(
        (end.x + launcher.x) / 2 + (end.x < launcher.x ? -52 : 52),
        Math.min(end.y - 68, (end.y + launcher.y) / 2 - 88),
      );
      const returnPath = new Phaser.Curves.QuadraticBezier(end, arc, launcher);
      positionBall(end, 1.29, .64);
      flight = scene.tweens.addCounter({
        from: 0,
        to: 1,
        duration: 440,
        onUpdate(tween) {
          const time = tween.getValue();
          const travel = Phaser.Math.Easing.Quadratic.InOut(clamp((time - .08) / .82, 0, 1));
          const squash = Math.max(0, 1 - time * 10);
          positionBall(returnPath.getPoint(travel), 1 + squash * .29, 1 - squash * .36, 90 * Math.sin(travel * Math.PI));
        },
        onComplete: finish,
      });
    }

    return true;
  }

  surface.addEventListener("focus", schedule);
  surface.addEventListener("blur", schedule);
  surface.addEventListener("keydown", event => {
    if (!size || launchLocked) return;
    const moves = { ArrowLeft: [21, 0], ArrowRight: [-21, 0], ArrowUp: [0, -21], ArrowDown: [0, 21] };
    const movement = moves[event.key];
    if (movement) {
      event.preventDefault();
      rotate(...movement);
    } else if (!result && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      const bounds = surface.getBoundingClientRect();
      landAt(bounds.left + size.width / 2, bounds.top + size.height / 2);
    }
  });
  controls.addEventListener("click", event => {
    const direction = Number(event.target.closest("[data-globe-zoom]")?.dataset.globeZoom);
    if (direction && !launchLocked) setZoom(zoom * (direction > 0 ? 1.25 : .8));
  });

  function cancelCarry() {
    carried?.ghost?.remove();
    carried?.trajectory?.remove();
    carried = null;
    tray?.classList.remove("spent");
    stage.classList.remove("aiming");
  }

  function pull(event) {
    const vx = event.clientX - carried.pointerX;
    const vy = event.clientY - carried.pointerY;
    const length = Math.hypot(vx, vy);
    const maxPull = clamp(window.innerHeight - carried.y - 12, 32, 96);
    const multiplier = length > maxPull ? maxPull / length : 1;
    const dx = vx * multiplier;
    const dy = vy * multiplier;
    const gravity = Math.max(4.65, (carried.y - surface.getBoundingClientRect().top) / maxPull);
    return {
      length,
      pulledX: carried.x + dx,
      pulledY: carried.y + dy,
      shotX: carried.x - dx * gravity,
      shotY: carried.y - dy * gravity,
    };
  }

  tray?.addEventListener("pointerdown", event => {
    if (!event.isPrimary || launchLocked) return;
    event.preventDefault();
    tray.setPointerCapture(event.pointerId);
    const bounds = tray.getBoundingClientRect();
    carried = {
      id: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
    };
  });
  tray?.addEventListener("pointermove", event => {
    if (carried?.id !== event.pointerId) return;
    const aim = pull(event);
    if (!carried.ghost && aim.length > 5) {
      carried.ghost = document.createElement("div");
      carried.ghost.className = "launch-ghost";
      carried.ghost.setAttribute("aria-hidden", "true");
      carried.ghost.innerHTML = tray.querySelector(".ball").outerHTML;
      document.body.append(carried.ghost);
      carried.trajectory = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      carried.trajectory.classList.add("launch-trajectory");
      carried.trajectory.setAttribute("aria-hidden", "true");
      document.body.append(carried.trajectory);
      tray.classList.add("spent");
      stage.classList.add("aiming");
      if (tutorialStep && !tutorialAimed) {
        tutorialStep.textContent = "Release when the dotted line points to Brazil.";
        tutorialAimed = true;
      }
    }
    if (!carried.ghost) return;
    const onGlobe = landingPoint(aim.shotX, aim.shotY);
    const midpointX = (aim.pulledX + aim.shotX) / 2 + (aim.shotX - aim.pulledX) * .045;
    const midpointY = (aim.pulledY + aim.shotY) / 2 - 43;
    const curve = `M${aim.pulledX},${aim.pulledY} Q${midpointX},${midpointY} ${aim.shotX},${aim.shotY}`;
    carried.trajectory.innerHTML = `<path d="${curve}"/><circle class="${onGlobe ? "on-globe" : ""}" cx="${aim.shotX}" cy="${aim.shotY}" r="8"/>`;
    carried.ghost.style.left = aim.pulledX + "px";
    carried.ghost.style.top = aim.pulledY + "px";
  });
  tray?.addEventListener("pointerup", event => {
    if (carried?.id !== event.pointerId) return;
    const aim = pull(event);
    if (aim.length <= 5) {
      armed = !armed;
      tray.setAttribute("aria-pressed", String(armed));
      stage.classList.toggle("armed", armed);
      schedule();
    } else if (aim.length > 9 && !landAt(aim.shotX, aim.shotY, aim.pulledX, aim.pulledY)) {
      instruction.textContent = "Bring the dotted ring onto the globe.";
    }
    cancelCarry();
    if (launchLocked) tray.classList.add("spent");
  });
  tray?.addEventListener("pointercancel", event => {
    if (carried?.id === event.pointerId) cancelCarry();
  });
  tray?.addEventListener("click", event => {
    if (event.detail === 0) {
      armed = true;
      tray.setAttribute("aria-pressed", "true");
      stage.classList.add("armed");
      surface.focus();
    }
  });

  const observer = new ResizeObserver(resize);
  observer.observe(surface);
  const game = new Phaser.Game({
    type: Phaser.CANVAS,
    parent: surface,
    width: 300,
    height: 300,
    transparent: true,
    banner: false,
    audio: { noAudio: true },
    input: { keyboard: false },
    scale: { zoom: 1 / density },
    scene: {
      create() {
        if (disposed) return;
        scene = this;
        texture = this.textures.createCanvas("expedition-globe", 1, 1);
        context = texture.getContext();
        draw.context(context);
        globeImage = this.add.image(0, 0, texture).setOrigin(0, 0);
        this.game.canvas.setAttribute("aria-hidden", "true");
        resize();

        this.input.on("pointerdown", pointer => {
          if (!launchLocked && !carried) spin = { id: pointer.id, x: pointer.x, y: pointer.y, travel: 0 };
        });
        this.input.on("pointermove", pointer => {
          if (!spin || carried || spin.id !== pointer.id || !pointer.isDown) return;
          const dx = pointer.x - spin.x;
          const dy = pointer.y - spin.y;
          spin.travel += Math.hypot(dx, dy);
          if (spin.travel > 5 * density) rotate(dx / density, dy / density);
          spin.x = pointer.x;
          spin.y = pointer.y;
        });
        this.input.on("pointerup", pointer => {
          if (!spin || spin.id !== pointer.id) return;
          if (armed && spin.travel <= 5 * density) {
            const bounds = surface.getBoundingClientRect();
            landAt(bounds.left + pointer.x / density, bounds.top + pointer.y / density);
          }
          spin = null;
        });
        this.input.on("pointerupoutside", () => { spin = null; });
        this.input.on("wheel", (pointer, hovered, dx, dy) => {
          if (!launchLocked) setZoom(zoom * (dy < 0 ? 1.12 : .89));
        });
      },
      update() {
        if (needsPaint && !disposed) paint();
      },
    },
  });

  return () => {
    disposed = true;
    observer.disconnect();
    cancelCarry();
    flight?.stop();
    projectile?.remove();
    game.destroy(true);
  };
}
