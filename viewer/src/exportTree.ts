/**
 * Save the Tree (a plain SVG drawing) as a PNG. The general-purpose exporter copies every style of every element, which loses the
 * stylesheet's rules on SVG parts (lines came out as black blobs) and, on a big tree, makes a copy so large that the picture is blank.
 * Here only the handful of properties the drawing uses are copied, so it is small, exact and quick.
 */
const PROPS = [
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-dasharray',
  'opacity',
  'font-size',
  'font-weight',
  'font-family',
  'text-anchor',
  'dominant-baseline',
  'paint-order',
  'stroke-linejoin',
  'stroke-opacity',
  'fill-opacity',
  'letter-spacing',
  'transform',
  'display',
  'visibility',
];

export async function treeToPng(box: HTMLElement, background: string, scale = 2): Promise<string> {
  const svg = box.querySelector('svg');
  if (!svg) throw new Error('nothing to capture');
  const W = box.clientWidth,
    H = box.clientHeight;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll('*')],
    to = [copy, ...copy.querySelectorAll('*')];
  const drop: Element[] = [];
  from.forEach((el, i) => {
    const out = to[i];
    if (!out) return;
    if (el.classList.contains('tgo') && !el.classList.contains('on')) {
      drop.push(out);
      return;
    } // hover-only icons (↗ 📌)
    const cs = getComputedStyle(el);
    const css = PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';');
    out.setAttribute('style', css);
    out.removeAttribute('class');
  });
  drop.forEach((d) => d.remove());
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', String(W));
  copy.setAttribute('height', String(H));
  copy.setAttribute('viewBox', `0 0 ${W} ${H}`);
  copy.setAttribute('style', 'overflow:hidden');
  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('width', String(W));
  bg.setAttribute('height', String(H));
  bg.setAttribute('fill', background);
  copy.insertBefore(bg, copy.firstChild);
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml;charset=utf-8' }),
  );
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok();
      img.onerror = () => fail(new Error('the browser could not draw the picture'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = W * scale;
    canvas.height = H * scale;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('no canvas available');
    g.scale(scale, scale);
    g.drawImage(img, 0, 0, W, H);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
