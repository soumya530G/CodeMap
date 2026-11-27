export class Widget {
  run() { return this.step(); }
  step() { return Widget.helper(); }
  static helper() { return 1; }
}
export class Sub extends Widget {
  go() { return super.run() + this.step() + this.missing(); }
}
