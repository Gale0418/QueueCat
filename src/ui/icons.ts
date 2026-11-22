const paths: Record<string, string> = {
  cat: '<path d="M4.2 10.2 3.6 4.7a1 1 0 0 1 1.4-.9l4.8 2.9a15 15 0 0 1 4.4 0l4.8-2.9a1 1 0 0 1 1.4.9l-.6 5.5c2.6 7.4-1.3 10.8-7.8 10.8S1.6 17.6 4.2 10.2Z"/><path d="m7.3 13 1 1.1 1.1-1.1m5.2 0 1 1.1 1.1-1.1m-6.7 3q2 2.4 4 0M4 16H2.2m19.6 0H20"/><path d="M6.4 10.2h.01M17.6 10.2h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M8 5.2v13.6a.8.8 0 0 0 1.24.67l10.6-6.8a.8.8 0 0 0 0-1.34L9.24 4.53A.8.8 0 0 0 8 5.2Z"/>',
  pause: '<path d="M8.5 5v14M15.5 5v14"/>',
  list: '<path d="M8.5 6.5H20M8.5 12H20M8.5 17.5H20M4 6.5h.01M4 12h.01M4 17.5h.01"/>',
  alert: '<path d="M10.4 4.3a1.8 1.8 0 0 1 3.2 0l7.6 13.7A1.8 1.8 0 0 1 19.6 20.5H4.4a1.8 1.8 0 0 1-1.6-2.5Z"/><path d="M12 9.5v4.5M12 17.2h.01"/>',
  check: '<path d="m5.5 12.5 4.2 4.2L18.8 7"/>',
  settings:
    '<path d="M4 7.5h16M4 16.5h16"/><circle cx="8.5" cy="7.5" r="2.7"/><circle cx="15.5" cy="16.5" r="2.7"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  up: '<path d="m6.5 14.5 5.5-5.5 5.5 5.5"/>',
  down: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
  trash: '<path d="M4.5 6.5h15M9.5 6.5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2.5M6.5 6.5l.9 13.2a1.5 1.5 0 0 0 1.5 1.3h6.2a1.5 1.5 0 0 0 1.5-1.3l.9-13.2M10 10.5v6.5M14 10.5v6.5"/>',
  retry: '<path d="M3.5 10.5a8.5 8.5 0 1 1 1.4 7M3.5 4.5v6h6"/>',
  folder: '<path d="M3.5 8V6.5a2 2 0 0 1 2-2h3.8l2.6 2.6h6.6a2 2 0 0 1 2 2v8.4a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/><path d="M9.5 13.2h.01M14.5 13.2h.01m-4 2.5q1.5 1.4 3 0"/>',
  link: '<path d="m9.5 14.5 5-5M8.2 15.8l-1.1 1.1a3.8 3.8 0 0 1-5.4-5.4l4.2-4.2a3.8 3.8 0 0 1 5.4 0M15.8 8.2l1.1-1.1a3.8 3.8 0 0 1 5.4 5.4l-4.2 4.2a3.8 3.8 0 0 1-5.4 0"/>',
  close: '<path d="m6.5 6.5 11 11M6.5 17.5l11-11"/>',
  moon: '<path d="M19.8 13.8A7.8 7.8 0 0 1 10.2 4.2a7.8 7.8 0 1 0 9.6 9.6Z"/>',
  bell: '<path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 5.5 2.5 6.8 2.5 8.5H4c0-1.7 2.5-3 2.5-8.5M10 20.5h4"/>',
};
export const icon = (name: string, cls = "") =>
  `<svg class="icon ${cls}" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths[name] || paths.list}</svg>`;
