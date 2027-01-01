import type { VehicleInput } from '../vehicle/Vehicle';
import type { ControlAction, Controls, SchemeName } from './controls';

const BLOCK_DEFAULT = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'Slash',
  'Numpad0',
]);

export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private controls: Controls;

  constructor(controls: Controls) {
    this.controls = controls;
    window.addEventListener('keydown', (e) => {
      if (BLOCK_DEFAULT.has(e.code) || this.controls.usesKey(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.down.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.down.clear();
    });
  }

  isDown(...codes: string[]) {
    for (const c of codes) if (this.down.has(c)) return true;
    return false;
  }

  wasPressed(...codes: string[]) {
    for (const c of codes) if (this.pressed.has(c)) return true;
    return false;
  }

  endFrame() {
    this.pressed.clear();
  }

  /** Drop every held/pressed key, used after a rebind capture so menu hotkeys stay quiet. */
  clear() {
    this.down.clear();
    this.pressed.clear();
  }

  /** Reads the vehicle input for a control scheme (default `solo`: arrows + Shift + Space). */
  actionPressed(scheme: SchemeName, action: ControlAction): boolean {
    return this.wasPressed(this.controls.get(scheme)[action]);
  }

  vehicleInput(scheme: SchemeName = 'solo'): VehicleInput {
    return this.vehicleInputFor(this.controls.get(scheme));
  }

  vehicleInputFor(map: Record<string, string>): VehicleInput {
    const left = this.isDown(map.left);
    const right = this.isDown(map.right);
    return {
      throttle: this.isDown(map.throttle) ? 1 : 0,
      brake: this.isDown(map.brake) ? 1 : 0,
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      handbrake: this.isDown(map.drift),
      nitro: this.isDown(map.nitro),
    };
  }
}
