import type { VehicleInput } from '../vehicle/Vehicle';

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

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (BLOCK_DEFAULT.has(e.code)) e.preventDefault();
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

  /** P1 = WASD + Left Shift + Space; P2 (split-screen) = Arrows + Right Shift + "/" or Numpad0. */
  vehicleInput(player: 1 | 2 = 1): VehicleInput {
    if (player === 2) {
      const left = this.isDown('ArrowLeft');
      const right = this.isDown('ArrowRight');
      return {
        throttle: this.isDown('ArrowUp') ? 1 : 0,
        brake: this.isDown('ArrowDown') ? 1 : 0,
        steer: (right ? 1 : 0) - (left ? 1 : 0),
        handbrake: this.isDown('Slash', 'Numpad0'),
        nitro: this.isDown('ShiftRight'),
      };
    }
    const left = this.isDown('KeyA');
    const right = this.isDown('KeyD');
    return {
      throttle: this.isDown('KeyW') ? 1 : 0,
      brake: this.isDown('KeyS') ? 1 : 0,
      steer: (right ? 1 : 0) - (left ? 1 : 0),
      handbrake: this.isDown('Space'),
      nitro: this.isDown('ShiftLeft'),
    };
  }
}
