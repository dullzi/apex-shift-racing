import { CAR_CONFIGS, type CarConfig } from '../graphics/glbCars';

const STAT_ROWS: Array<{ key: keyof CarConfig['stats']; label: string }> = [
  { key: 'topSpeed', label: 'Top Speed' },
  { key: 'accel', label: 'Akselerasi' },
  { key: 'handling', label: 'Handling' },
  { key: 'nitro', label: 'Nitro' },
];

export class GarageUI {
  readonly root: HTMLElement;
  private grid: HTMLElement;
  private cards: HTMLButtonElement[] = [];
  private currentId = '';
  private loadingId: string | null = null;
  private focusIndex = 0;
  onSelect: (id: string) => void = () => {};

  constructor() {
    const root = document.getElementById('garage');
    const grid = document.getElementById('garage-grid');
    if (!root || !grid) throw new Error('Garage elements not found');
    this.root = root;
    this.grid = grid;

    CAR_CONFIGS.forEach((car, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'garage-card';
      card.dataset.id = car.id;
      card.innerHTML = `
        <div class="gc-top">
          <span class="gc-key">${index + 1}</span>
          <span class="gc-class class-${car.class.replace('+', 'plus')}">Class ${car.class}</span>
        </div>
        <div class="gc-name">${car.name}</div>
        <div class="gc-model">${car.modelName} · ${car.classLabel}</div>
        <div class="gc-stats">
          ${STAT_ROWS.map(
            (row) => `
            <div class="gc-stat">
              <span class="gc-stat-label">${row.label}</span>
              <span class="gc-bar"><i style="width:${car.stats[row.key]}%"></i></span>
              <span class="gc-stat-val">${car.stats[row.key]}</span>
            </div>`,
          ).join('')}
        </div>
        <div class="gc-foot"><span class="gc-status"></span></div>
      `;
      card.addEventListener('click', () => {
        this.focusIndex = index;
        this.onSelect(car.id);
      });
      this.grid.appendChild(card);
      this.cards.push(card);
    });
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(currentId: string) {
    this.currentId = currentId;
    this.focusIndex = Math.max(0, CAR_CONFIGS.findIndex((c) => c.id === currentId));
    this.root.classList.remove('hidden');
    this.refresh();
  }

  close() {
    this.root.classList.add('hidden');
  }

  setCurrent(id: string) {
    this.currentId = id;
    const idx = CAR_CONFIGS.findIndex((c) => c.id === id);
    if (idx >= 0) this.focusIndex = idx;
    this.refresh();
  }

  setLoading(id: string | null) {
    this.loadingId = id;
    this.refresh();
  }

  moveFocus(delta: number) {
    const n = CAR_CONFIGS.length;
    this.focusIndex = (this.focusIndex + delta + n) % n;
    this.refresh();
  }

  selectFocused() {
    const car = CAR_CONFIGS[this.focusIndex];
    if (car) this.onSelect(car.id);
  }

  private refresh() {
    this.cards.forEach((card, index) => {
      const id = CAR_CONFIGS[index].id;
      card.classList.toggle('selected', id === this.currentId);
      card.classList.toggle('focused', this.isOpen && index === this.focusIndex);
      card.classList.toggle('loading', id === this.loadingId);
      const status = card.querySelector('.gc-status');
      if (status) {
        status.textContent = id === this.loadingId ? 'Memuat model…' : id === this.currentId ? 'Terpasang' : '';
      }
    });
  }
}
