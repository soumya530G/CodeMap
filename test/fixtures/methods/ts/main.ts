import * as lib from './lib';
import { Widget } from './lib';

lib.helper(1);
Widget.make();
const w = new Widget();
w.run();
function f(x: Widget) { x.run(); }
other.run();
