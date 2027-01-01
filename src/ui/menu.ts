import { MAPS, type MapLook } from '../arena/maps';
import { MATCHES, type Match } from '../game/matches';
import { ARMS, FIGHTERS, type Choice } from '../game/roster';
import { recall, remember } from '../core/storage';
import { WEAPONS, type WeaponDef } from '../fighter/weapons';

const $ = (id: string) => document.getElementById(id)!;
/** Every button that picks one of something: `data-fighter`, `data-map` and so on. */
const choices = (tab: Tab) => document.querySelectorAll<HTMLElement>(`[data-${tab}]`);

/** What there is to settle before a fight, in the order the menu lists it. */
const TABS = ['fighter', 'weapon', 'match', 'map'] as const;
type Tab = (typeof TABS)[number];
const CHOICES: Record<Tab, readonly Choice[]> = { fighter: FIGHTERS, weapon: ARMS, match: MATCHES, map: MAPS };

/** The one chosen last time, or the first. */
const lastPicked = <T extends { id: string }>(key: string, list: readonly T[]): T => list.find((x) => x.id === recall(key)) ?? list[0];

/** What the menu needs from the game behind it. */
interface Host {
  /** Whether the home page is showing, rather than a fight. */
  showing(): boolean;
  /** Somebody clicked: from now on the browser allows sound. */
  touched(): void;
  /** Put whoever is chosen in front of the camera. */
  preview(): void;
  showMap(): void;
  /** Get a match's opponents ready; animals take a few seconds the first time. */
  gather(match: Match): Promise<unknown>;
  fight(): void;
}

/** The home page: who fights, with what, against whom and where. */
export class Menu {
  match = lastPicked('match', MATCHES);
  map: MapLook = lastPicked('map', MAPS);
  /** What is behind the menu: your fighter waiting in the pen, or who you will meet, in the ring. */
  view: 'pen' | 'ring' = 'pen';
  /** How far the player has turned each view by dragging. */
  readonly angle = { pen: -0.22, ring: 0 };
  /** Which row is open. */
  private tab: Tab = 'fighter';
  fighter = FIGHTERS.find((f) => f.id === 'aldric')!;
  private arm = ARMS[0];

  constructor(private readonly host: Host) {
    this.layCards();
    this.refresh();
    this.bindChoices();
    this.bindKeys();
    this.bindDrag();
    $('startFight').addEventListener('click', () => this.start());
  }

  get weapon(): WeaponDef { return WEAPONS[this.arm.id]; }

  show(on: boolean) { $('menu').classList.toggle('hidden', !on); }

  /** A picture card for everything there is to choose. */
  private layCards() {
    for (const tab of TABS) $(`cards-${tab}`).append(...CHOICES[tab].map(({ id, name }) => {
      const card = document.createElement('button'), picture = new Image(), label = document.createElement('span');
      card.type = 'button';
      card.dataset[tab] = id;
      picture.src = `${import.meta.env.BASE_URL}menu/${tab}-${id}.webp`;
      picture.alt = '';
      picture.draggable = false;
      label.textContent = name;
      card.append(picture, label);
      return card;
    }));
  }

  /** Make the page show what is chosen. */
  private refresh() {
    const picked: Record<Tab, Choice> = { fighter: this.fighter, weapon: this.arm, match: this.match, map: this.map };
    for (const tab of TABS) {
      const row = $(`tab-${tab}`), open = tab === this.tab;
      row.ariaSelected = String(open);
      $(`cards-${tab}`).classList.toggle('hidden', !open);
      for (const b of choices(tab)) {
        b.ariaPressed = String(b.dataset[tab] === picked[tab].id);
      }
      row.querySelector('b')!.textContent = picked[tab].name;
    }
    $('pickDesc').textContent = picked[this.tab].desc;
  }

  /** Pick a fighter and a weapon, and look at them in the pen. */
  private pickFighter(fighter: typeof this.fighter, arm: typeof this.arm) {
    this.host.touched();
    if (fighter === this.fighter && arm === this.arm && this.view === 'pen') return;
    this.view = 'pen';
    this.fighter = fighter;
    this.arm = arm;
    this.refresh();
    if (this.host.showing()) this.host.preview();
  }

  /** Pick a match or a map, and look at it from inside the ring. */
  private async pickFight(match: Match, map: MapLook) {
    this.host.touched();
    if (map !== this.map) {
      this.map = map;
      remember('map', map.id);
      this.host.showMap();
    }
    this.match = match;
    remember('match', match.id);
    this.view = 'ring';
    this.refresh();
    await this.host.gather(match);
    if (this.host.showing() && this.view === 'ring' && this.match === match) this.host.preview();
  }

  /** Open a row, and look at what it is about: your own man in the pen, or the ring. */
  private openTab(tab: Tab) {
    this.tab = tab;
    this.refresh();
    const view = tab === 'match' || tab === 'map' ? 'ring' : 'pen';
    if (view === this.view) return;
    if (view === 'ring') void this.pickFight(this.match, this.map);
    else this.pickFighter(this.fighter, this.arm);
  }

  private async start() {
    this.host.touched();
    const match = this.match;
    await this.host.gather(match); // at once, unless an animal is still being made
    if (this.host.showing() && this.match === match) this.host.fight();
  }

  private bindChoices() {
    const on = (tab: Tab, pick: (value: string) => void) => {
      $(`tab-${tab}`).addEventListener('click', () => this.openTab(tab));
      for (const b of choices(tab)) b.addEventListener('click', () => pick(b.dataset[tab]!));
    };
    on('fighter', (v) => this.pickFighter(FIGHTERS.find((f) => f.id === v)!, this.arm));
    on('weapon', (v) => this.pickFighter(this.fighter, ARMS.find((a) => a.id === v)!));
    on('match', (v) => this.pickFight(MATCHES.find((m) => m.id === v)!, this.map));
    on('map', (v) => this.pickFight(this.match, MAPS.find((m) => m.id === v)!));
  }

  private bindKeys() {
    const keys = $('keys') as HTMLDialogElement;
    $('pauseKeys').append(...keys.querySelector('dl')!.cloneNode(true).childNodes); // the pause screen lists the same controls
    $('showKeys').addEventListener('click', () => keys.showModal());
    $('hideKeys').addEventListener('click', () => keys.close());
    window.addEventListener('keydown', (e) => {
      if (!this.host.showing() || keys.open || !$('loading').classList.contains('hidden')) return;
      if (e.code === 'ArrowLeft') this.nextCard(-1);
      else if (e.code === 'ArrowRight') this.nextCard(1);
      else if (e.code === 'ArrowUp') this.nextTab(-1);
      else if (e.code === 'ArrowDown') this.nextTab(1);
      else if (e.code === 'Enter' && (!(e.target instanceof HTMLButtonElement) || e.target.ariaPressed === 'true' || e.target.ariaSelected === 'true')) $('startFight').click();
      else return;
      e.preventDefault();
      // Or the key press that starts the fight would also skip the entrance.
      e.stopImmediatePropagation();
    });
  }

  private nextTab(by: number) {
    const tab = TABS[(TABS.indexOf(this.tab) + by + TABS.length) % TABS.length];
    if (document.activeElement?.role === 'tab') $(`tab-${tab}`).focus();
    this.openTab(tab);
  }

  private nextCard(by: number) {
    const cards = [...choices(this.tab)];
    cards[(cards.findIndex((b) => b.ariaPressed === 'true') + by + cards.length) % cards.length].click();
  }

  /** Dragging the empty part of the page turns the view. */
  private bindDrag() {
    const page = $('menu');
    let from: number | null = null;
    page.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('button, .panel, .shelf, dialog')) return;
      from = e.clientX;
      page.classList.add('dragging');
    });
    window.addEventListener('pointermove', (e) => {
      if (from === null || !this.host.showing()) return;
      this.angle[this.view] -= (e.clientX - from) * (this.view === 'pen' ? 0.01 : 0.006);
      from = e.clientX;
    });
    const stop = () => {
      from = null;
      page.classList.remove('dragging');
    };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }
}
