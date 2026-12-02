const paths = {
  play: '<path d="m9 5 11 7-11 7V5Z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z"/>',
  chart: '<path d="M4 19h16M7 15v-4m5 4V6m5 9V9"/>',
  flame: '<path d="M12 22c4 0 7-2.9 7-7 0-3-1.7-5.5-3.5-7-.2 2-1.2 2.8-2 3-1-3.2-.3-5.4.4-8C9 5.4 5 10 5 15c0 4.1 3 7 7 7Z"/><path d="M9 18c0-1.7 1.2-3 3-4 .2 1.1 1.5 2 1.5 3.4A2.3 2.3 0 0 1 11.3 20 2.3 2.3 0 0 1 9 18Z"/>',
  pin: '<path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.6"/>',
  flag: '<path d="M5 21V4m0 1c6-5 8 4 14-1v11c-6 5-8-4-14 1"/>',
  rotate: '<path d="M3.5 11a8.5 8.5 0 1 1 1.8 6.2M3.5 5v6h6"/>',
  settings: '<path d="m9 3-.8 2.6L6.5 7 4 6.6 2.7 9l1.7 2v2l-1.7 2L4 17.4l2.5-.4 1.7 1.4L9 21h3l.9-2.6 1.8-1.3 2.5.4 1.3-2.4-1.7-2v-2l1.7-2-1.3-2.4-2.5.4-1.8-1.4L12 3Z" transform="translate(1.3)"/><circle cx="11.8" cy="12" r="3"/>',
  chevron: '<path d="m7 9 5 5 5-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  fit: '<path d="M9 4H4v5m11-5h5v5m0 6v5h-5M4 15v5h5"/>',
  bulb: '<path d="M9 18h6m-5 3h4M9 15c0-1.5-3-2.3-3-6a6 6 0 1 1 12 0c0 3.7-3 4.5-3 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.8"/><path d="m15 15 4 4"/>',
  award: '<circle cx="12" cy="9" r="5"/><path d="m8.5 13-2 8 5.5-2 5.5 2-2-8"/>',
  book: '<path d="M3 5c4-1 7 0 9 2 2-2 5-3 9-2v14c-4-1-7 0-9 2-2-2-5-3-9-2Zm9 2v14"/>',
  hand: '<path d="M8 13V7a1.5 1.5 0 0 1 3 0v4-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 1 1 3 0v5-2a1.5 1.5 0 1 1 3 0v4a7 7 0 0 1-7 7h-1c-2 0-3-1-4-2l-4-5a1.6 1.6 0 0 1 2.4-2Z"/>'
};

export function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? ""}</svg>`;
}
