const shapes = {
  ball: '<circle cx="12" cy="12" r="9"/><path d="M4 7c5 0 10 4 11 13M9 3c0 4.6 4.5 9.5 12 10"/>',
  brand: '<path d="M2 11h4M1 15h5M4 19h4"/><circle cx="15" cy="11.5" r="8.4"/><path d="M8.1 6.8c4 .7 7.7 5.5 8.5 12.9M13.2 3.4c.2 4.4 4.8 8 9.9 8.3"/>',
  play: '<path d="m8 4 12 8-12 8z" fill="currentColor" stroke-linejoin="round"/>',
  book: '<path d="M3 5c3-1.2 6-1 9 1.3 3-2.3 6-2.5 9-1.3v14c-3-1.2-6-1-9 1.2-3-2.2-6-2.4-9-1.2zM12 7v13"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3zM16 9l5 6m0-6-5 6"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M2.8 20v-2c0-3 2.7-5 6.2-5s6.2 2 6.2 5v2M16 5.4a3 3 0 0 1 0 5.6m2 2.8c2 .8 3 2.4 3 4.2v2"/>',
  court: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 8h18M3 16h18M12 5v14M7 8v8m10-8v8m-10-4h10"/>',
  tune: '<path d="M3 7h10m4 0h4M3 17h4m4 0h10"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18Z"/>',
  keys: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8"/>',
  trophy: '<path d="M7 3h10v6a5 5 0 0 1-10 0V3Zm0 2H3v3a4 4 0 0 0 4.8 4M17 5h4v3a4 4 0 0 1-4.8 4M12 14v5m-5 2h10m-7-2h4"/>',
  send: '<path d="M3 12h14m-5-5 5 5-5 5"/>',
  link: '<path d="m10 14 4-4m-6 4-1 1a3 3 0 0 0 4.2 4.2l3.3-3.3a3 3 0 0 0 0-4.2M16 10l1-1A3 3 0 0 0 12.8 4.8L9.5 8.1a3 3 0 0 0 0 4.2"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="3.5"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V4H4v12h4"/>',
  heart: '<path d="M3 12h4l3-6 4 12 3-6h4"/>',
  pointer: '<path d="M7 12V5a2 2 0 0 1 4 0v6-3a2 2 0 0 1 4 0v3-1a2 2 0 0 1 4 0v6c0 4-2.2 6-6 6-3 0-4.4-1.4-6-3.4l-3.2-4.3A1.8 1.8 0 0 1 6.6 12l2 1.8"/>',
  flag: '<path d="M5 21V4c4-4 9 4 15 0v9c-6 4-11-4-15 0"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  undo: '<path d="M4 10h12a4 4 0 0 1 0 8h-3M4 10l5-5m-5 5 5 5"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><path d="m12 12 8-8"/>',
  bolt: '<path d="m14 2-10 12h7l-1 8 10-13h-7z"/>',
  door: '<path d="M14 8V4H4v16h10v-4m-3-4h10m-4-4 4 4-4 4"/>',
  check: '<path d="m4 12 5 5L20 6"/>'
};
export function icon(name, size = 20) {
  return '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+shapes[name]+'</svg>';
}
export function paintIcons(container = document) {
  container.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon, el.dataset.size || 20); });
}
