import { Base } from 'some-outside-library';

class Greeter {
  greet() { return 1; }
  hello() { this.greet(); this.gret(); }
}

class Ext extends Base {
  go() { this.whatever(); }
}

export { Greeter, Ext };
