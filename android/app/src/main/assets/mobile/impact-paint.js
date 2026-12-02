"use strict";

const paintFallback = ["#ffbd89", "#ffe4b2", "#fb938c"];

function loadImpactFlag(source, invalidate) {
  const flag = { image: new Image(), colours: paintFallback };
  flag.image.onload = () => {
    const samples = document.createElement("canvas");
    samples.width = 15;
    samples.height = 9;
    const brush = samples.getContext("2d", { willReadFrequently: true });
    brush.drawImage(flag.image, 0, 0, samples.width, samples.height);
    const { data } = brush.getImageData(0, 0, samples.width, samples.height);
    const buckets = new Map();
    for (let offset = 0; offset < data.length; offset += 4) {
      if (data[offset + 3] < 200) continue;
      const red = data[offset];
      const green = data[offset + 1];
      const blue = data[offset + 2];
      const key = (red >> 5) * 64 + (green >> 5) * 8 + (blue >> 5);
      const bucket = buckets.get(key);
      if (bucket) bucket.count += 1;
      else buckets.set(key, { count: 1, colour: `rgb(${red}, ${green}, ${blue})` });
    }
    const colours = [...buckets.values()].sort((a, b) => b.count - a.count).slice(0, 4).map(bucket => bucket.colour);
    if (colours.length) flag.colours = colours;
    invalidate();
  };
  flag.image.src = source;
  return flag;
}

function tracePaintEdge(context, x, y, radius, lobes) {
  context.beginPath();
  for (let index = 0; index < 48; index += 1) {
    const angle = index * Math.PI / 24;
    const scallop = radius * (1 + .08 * Math.sin(angle * lobes) + .04 * Math.cos(angle * (lobes - 2)));
    const pointX = x + Math.cos(angle) * scallop;
    const pointY = y + Math.sin(angle) * scallop;
    if (index === 0) context.moveTo(pointX, pointY);
    else context.lineTo(pointX, pointY);
  }
  context.closePath();
}

function paintCountryFlag({ context, projection, draw, country, flag, impact, visible }) {
  const [[left, top], [right, bottom]] = draw.bounds(country.geometry);
  const dimensions = [right - left, bottom - top];
  const marker = country.marker && visible(country.location) && Math.min(...dimensions) < 15;
  if (!marker && (!Number.isFinite(left) || Math.min(...dimensions) <= 0)) return;

  const [markerX, markerY] = marker ? projection(country.location) : [0, 0];
  const area = marker
    ? [markerX - 10, markerY - 10, markerX + 10, markerY + 10]
    : [left, top, right, bottom];
  const [x0, y0, x1, y1] = area;
  const traceCountry = () => {
    context.beginPath();
    if (marker) context.ellipse(markerX, markerY, 10, 8, -.15, 0, 2 * Math.PI);
    else draw(country.geometry);
  };

  context.save();
  traceCountry();
  context.clip("evenodd");
  if (impact && impact.reveal < 1) {
    const [x, y] = projection(impact.position);
    const reach = Math.hypot(Math.max(Math.abs(x0 - x), Math.abs(x1 - x)), Math.max(Math.abs(y0 - y), Math.abs(y1 - y)));
    tracePaintEdge(context, x, y, Math.max(.2, reach * 1.12 * impact.reveal), 9);
    context.clip();
  }

  context.fillStyle = flag.colours[0];
  context.fillRect(x0, y0, x1 - x0, y1 - y0);
  if (flag.image.complete && flag.image.naturalWidth) {
    context.drawImage(flag.image, x0, y0, x1 - x0, y1 - y0);
  }
  context.restore();

  if (!impact || impact.reveal >= 1) {
    traceCountry();
    context.strokeStyle = "#fff1cf";
    context.lineWidth = marker ? 1.5 : 1.15;
    context.stroke();
  }
}

const splashDrops = [
  [-2.85, 25, 2.4], [-2.19, 37, 1.5], [-1.61, 31, 3.2],
  [-1.17, 22, 1.8], [-.56, 40, 2.85], [.04, 28, 1.6],
  [.5, 35, 2.3], [1.09, 25, 3], [1.81, 37, 1.4], [2.40, 30, 2.05],
];

function drawFlagSplat(context, x, y, time, colours) {
  if (time >= .82) return;

  context.save();
  const burst = 1 - Math.pow(1 - Math.min(1, time / .34), 3);
  const fade = Math.max(0, 1 - time / .82);
  const size = (3.5 + 17 * burst) * (1 - time * .32);
  context.globalAlpha = fade * .96;
  tracePaintEdge(context, x, y, size, 7);
  const wash = context.createRadialGradient(x - size * .13, y - size * .28, 0, x, y, size * 1.18);
  wash.addColorStop(0, colours[0]);
  wash.addColorStop(1, colours[1 % colours.length]);
  context.fillStyle = wash;
  context.fill();
  context.strokeStyle = "#fff3d4";
  context.lineWidth = 1.35;
  context.stroke();
  context.globalAlpha = fade * .9;
  for (const [index, [angle, distance, radius]] of splashDrops.entries()) {
    const reach = distance * (.3 + burst * .75);
    const dropX = x + Math.cos(angle) * reach;
    const dropY = y + Math.sin(angle) * reach + time * time * 16;
    context.beginPath();
    context.ellipse(dropX, dropY, radius * (1.6 - .5 * time), radius, angle, 0, 2 * Math.PI);
    context.fillStyle = colours[index % colours.length];
    context.fill();
    context.strokeStyle = "#fff1ce";
    context.lineWidth = .5;
    context.stroke();
  }
  context.restore();
}
