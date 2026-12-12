const shapes = {
  activity: 'M3 18V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM7 15v-3m5 3V8m5 7v-5',
  location: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  calendar: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 4h2m4 0h2m-8 3h2',
  refresh: 'M21 10a9 9 0 0 0-16-4L3 9m0-5v5h5M3 14a9 9 0 0 0 16 4l2-3m0 5v-5h-5',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  shrink: 'M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3',
  moon: 'M20.9 13.8A9.2 9.2 0 0 1 10 3a9.1 9.1 0 1 0 10.9 10.8Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5',
  tag: 'M3 4h18v12h-5l-4 4-4-4H3ZM8 10h8',
  panels: 'M2 4h20v16H2ZM7 4v16M17 4v16',
  close: 'M6 6l12 12m0-12L6 18',
  down: 'm6 9 6 6 6-6', left: 'm14 6-6 6 6 6', right: 'm10 6 6 6-6 6',
  plus: 'M5 12h14M12 5v14', minus: 'M5 12h14',
  home: 'M3 11l9-8 9 8M6 10v10h12V10M10 20v-6h4v6',
  overview: 'M12 3 2 8l10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  solar: 'M5 4h14l3 12H2ZM4 10h16M10 4l-1 12m5-12 1 12m-3 0v4m-4 0h8',
  tower: 'M5 21 11 3h2l6 18M8 6h8l2 2H6Zm-1 6h10l4 2H3Zm1 3 8 6m0-6-8 6',
  bolt: 'M14 2 4 14h7l-1 8 10-13h-7Z',
  chart: 'M3 3v17h18M6 14l5-6 4 3 6-7',
  equipment: 'M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h7v7h-7Z',
  pointer: 'm4 3 16 9-7 2-3 7zM15 16l5 5',
  link: 'M7 17 19 5M9 5h10v10',
  逆变器: 'M3 3h18v18H3ZM3 21 21 3M6 7h5m-5 3h2m5 7q1-3 2-1t3-1',
  箱变: 'M2 6h20v14H2ZM6 6V3h12v3M12 6v14M5 10h4m-4 3h4m6-3h4m-4 3h4',
  主变: 'M4 8h16v11H4ZM7 8V3m10 5V3M5 5h4m6 0h4M8 11v5m4-5v5m4-5v5M2 21h20',
  气象站: 'M12 4v17m-5 0h10M5 10h14m-7-6h8l-2 3h-6M5 8v4m14-4v4M3 15q2 2 4 0m10 0q2 2 4 0',
  SVG: 'M2 7h5m-5 4h3m-3 4h5m5-12v18m5-18v18m0-9h5M8 12h4'
};

export function icon(element, name) {
  const path = Object.hasOwn(shapes, name) ? shapes[name] : shapes.equipment;
  element.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}
