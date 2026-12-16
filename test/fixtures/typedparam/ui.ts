import { Widget } from './widget';

export function show(w: Widget) {
  return w.render();
}

export function other(w) {
  return w.dispose();
}
