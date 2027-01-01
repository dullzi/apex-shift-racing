export type ControlAction = 'throttle' | 'brake' | 'left' | 'right' | 'nitro' | 'drift' | 'reset' | 'camera';
export type SchemeName = 'solo' | 'p1' | 'p2';
export type KeyMap = Record<ControlAction, string>;
export type ControlSchemes = Record<SchemeName, KeyMap>;

export const CONTROL_ACTIONS: Array<{ action: ControlAction; label: string }> = [
  { action: 'throttle', label: 'Gas' },
  { action: 'brake', label: 'Rem' },
  { action: 'left', label: 'Kiri' },
  { action: 'right', label: 'Kanan' },
  { action: 'nitro', label: 'Nitro' },
  { action: 'drift', label: 'Drift' },
  { action: 'reset', label: 'Reset Checkpoint' },
  { action: 'camera', label: 'Ganti Kamera' },
];

export const SCHEME_ORDER: SchemeName[] = ['solo', 'p1', 'p2'];

export const SCHEME_LABEL: Record<SchemeName, string> = {
  solo: 'VS AI',
  p1: '1 VS 1 · P1',
  p2: '1 VS 1 · P2',
};

export const DEFAULT_SCHEMES: ControlSchemes = {
  solo: { throttle: 'ArrowUp', brake: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', nitro: 'ShiftLeft', drift: 'Space', reset: 'KeyR', camera: 'KeyC' },
  p1: { throttle: 'KeyW', brake: 'KeyS', left: 'KeyA', right: 'KeyD', nitro: 'ShiftLeft', drift: 'Space', reset: 'KeyR', camera: 'KeyC' },
  p2: { throttle: 'ArrowUp', brake: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', nitro: 'ShiftRight', drift: 'Slash', reset: 'ControlRight', camera: 'KeyV' },
};

const STORAGE_KEY = 'neonapex.controls.v1';

export function keyLabel(code: string): string {
  switch (code) {
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'Space':
      return 'Space';
    case 'ShiftLeft':
      return 'Shift';
    case 'ShiftRight':
      return 'Shift Kanan';
    case 'ControlLeft':
      return 'Ctrl';
    case 'ControlRight':
      return 'Ctrl Kanan';
    case 'AltLeft':
      return 'Alt';
    case 'AltRight':
      return 'Alt Kanan';
    case 'Slash':
      return '/';
    case 'Backslash':
    case 'IntlBackslash':
      return '\\';
    case 'Semicolon':
      return ';';
    case 'Quote':
      return "'";
    case 'Comma':
      return ',';
    case 'Period':
      return '.';
    case 'BracketLeft':
      return '[';
    case 'BracketRight':
      return ']';
    case 'Minus':
      return '-';
    case 'Equal':
      return '=';
    case 'Backquote':
      return '`';
    case 'Tab':
      return 'Tab';
    case 'Enter':
      return 'Enter';
    case 'NumpadEnter':
      return 'Num Enter';
    case 'Backspace':
      return 'Backspace';
    case 'CapsLock':
      return 'Caps';
  }
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad/.test(code)) return `Num ${code.slice(6)}`;
  return code;
}

function cloneSchemes(src: ControlSchemes): ControlSchemes {
  return {
    solo: { ...src.solo },
    p1: { ...src.p1 },
    p2: { ...src.p2 },
  };
}

function parseSchemes(raw: unknown): ControlSchemes {
  const out = cloneSchemes(DEFAULT_SCHEMES);
  if (!raw || typeof raw !== 'object') return out;
  for (const scheme of SCHEME_ORDER) {
    const saved = (raw as Record<string, unknown>)[scheme];
    if (!saved || typeof saved !== 'object') continue;
    for (const { action } of CONTROL_ACTIONS) {
      const code = (saved as Record<string, unknown>)[action];
      if (typeof code === 'string' && code.length > 0 && code !== 'Escape') out[scheme][action] = code;
    }
  }
  return out;
}

export class Controls {
  private schemes: ControlSchemes;
  onChange: (() => void) | null = null;

  constructor() {
    this.schemes = parseSchemes(this.read());
  }

  private read(): unknown {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    } catch {
      return null;
    }
  }

  private save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.schemes));
    } catch {
      /* storage unavailable */
    }
  }

  get(scheme: SchemeName): KeyMap {
    return this.schemes[scheme];
  }

  snapshot(): ControlSchemes {
    return cloneSchemes(this.schemes);
  }

  usesKey(code: string): boolean {
    for (const scheme of SCHEME_ORDER) {
      const map = this.schemes[scheme];
      for (const { action } of CONTROL_ACTIONS) if (map[action] === code) return true;
    }
    return false;
  }

  /** Binds `code` to `action`; a code already used by another action of the same scheme is swapped. */
  bind(scheme: SchemeName, action: ControlAction, code: string) {
    if (!code || code === 'Escape') return;
    const map = this.schemes[scheme];
    const prev = map[action];
    if (prev === code) return;
    for (const { action: other } of CONTROL_ACTIONS) {
      if (other !== action && map[other] === code) map[other] = prev;
    }
    map[action] = code;
    this.save();
    this.onChange?.();
  }

  reset(scheme: SchemeName) {
    this.schemes[scheme] = { ...DEFAULT_SCHEMES[scheme] };
    this.save();
    this.onChange?.();
  }

  resetAll() {
    this.schemes = cloneSchemes(DEFAULT_SCHEMES);
    this.save();
    this.onChange?.();
  }
}
