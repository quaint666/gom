import { Component, type ComponentChildren } from 'preact';

interface KeptProps {
  /** Everything what is drawn depends on: while each is the same as last time, nothing is drawn again. */
  inputs: readonly unknown[];
  draw: () => ComponentChildren;
}

/** A part that is drawn again only when something it shows has changed. */
export class Kept extends Component<KeptProps> {
  override shouldComponentUpdate(next: KeptProps): boolean {
    const now = this.props.inputs;
    return next.inputs.length !== now.length || next.inputs.some((value, i) => !Object.is(value, now[i]));
  }

  override render(): ComponentChildren {
    return this.props.draw();
  }
}
