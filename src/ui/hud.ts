import * as THREE from 'three';
import type { Being } from '../game/being';
import type { Fighter } from '../fighter/fighter';

const $ = (id: string) => document.getElementById(id)!;

export class Hud {
  private readonly root = $('hud');
  private readonly enemyBlock = $('enemy');
  private readonly enemyName = $('enemyName');
  private readonly roundLabel = $('roundLabel');
  private readonly enemyFill = $('enemyFill');
  private readonly youFill = $('youFill');
  private readonly youWind = $('youWind');
  private readonly youName = $('youName');
  private readonly youState = $('youState');
  private readonly enemyState = $('enemyState');
  private readonly killLabel = $('killLabel');
  private readonly padDot = $('padDot');
  private readonly popups = $('popups');
  private readonly banner = $('banner');
  private readonly bannerTitle = $('bannerTitle');
  private readonly bannerSub = $('bannerSub');
  private readonly vignette = $('vignette');
  private readonly captionBox = $('caption');
  private readonly captionName = $('captionName');
  private readonly captionDetail = $('captionDetail');
  private readonly fade = $('fade');
  private readonly take = $('take');
  private readonly takeKey = $('takeKey');
  private readonly takeName = $('takeName');
  private readonly v = new THREE.Vector3();

  show(on: boolean) {
    this.root.classList.toggle('hidden', !on);
  }

  update(you: Fighter, enemy: Being | null, round: number, kills: number, hand: THREE.Vector2, thrust: boolean) {
    this.youName.textContent = you.name;
    this.youFill.style.width = `${Math.max(0, (you.hp / you.maxHp) * 100)}%`;
    this.youFill.classList.toggle('bleeding', you.bleed > 0.6 && !you.dead);
    this.youWind.style.transform = `scaleX(${you.wind.toFixed(3)})`;
    this.youWind.classList.toggle('low', you.wind < 0.3);
    this.vignette.classList.toggle('hurt', !you.dead && (you.hp / you.maxHp < 0.45 || you.bleed > 0.6));
    this.youState.textContent = you.statusText;
    this.killLabel.textContent = round ? `Kills ${kills}` : '';
    this.enemyBlock.classList.toggle('hidden', !enemy);
    if (enemy) {
      this.enemyName.textContent = enemy.name;
      this.roundLabel.textContent = round ? `Round ${round}` : ''; // 0: a match of one fight only
      this.enemyFill.style.width = `${Math.max(0, (enemy.hp / enemy.maxHp) * 100)}%`;
      this.enemyFill.classList.toggle('bleeding', enemy.bleed > 0.6 && !enemy.dead);
      this.enemyState.textContent = enemy.statusText;
    }
    this.padDot.style.left = `${((hand.x + 0.62) / 1.24) * 100}%`;
    this.padDot.style.top = `${((0.48 - hand.y) / 1.03) * 100}%`;
    this.padDot.classList.toggle('thrust', thrust);
  }

  popup(text: string, p: THREE.Vector3, camera: THREE.Camera, cls: string) {
    this.v.copy(p).project(camera);
    if (this.v.z > 1) return;
    const el = document.createElement('div');
    el.className = `popup ${cls}`;
    el.textContent = text;
    el.style.left = `${(this.v.x * 0.5 + 0.5) * window.innerWidth}px`;
    el.style.top = `${(-this.v.y * 0.5 + 0.5) * window.innerHeight}px`;
    this.popups.appendChild(el);
    window.setTimeout(() => el.remove(), 1100);
  }

  showBanner(title: string, sub: string, clickable = false) {
    this.bannerTitle.textContent = title;
    this.bannerSub.textContent = sub;
    this.banner.classList.remove('hidden');
    this.banner.classList.toggle('clickable', clickable);
  }

  /** A name, small, at the edge of the picture. */
  caption(name: string, detail: string) {
    this.captionName.textContent = name;
    this.captionDetail.textContent = detail;
    this.captionBox.classList.remove('on');
    void this.captionBox.offsetWidth; // restart its animation
    this.captionBox.classList.add('on');
  }

  /** Black bars and no gauges while the entrance plays. */
  cinema(on: boolean) {
    document.body.classList.toggle('cinema', on);
    if (!on) this.captionBox.classList.remove('on');
  }

  /** Come up out of black. */
  fadeIn() {
    this.fade.classList.remove('up');
    void this.fade.offsetWidth;
    this.fade.classList.add('up');
  }

  /** Say what a key or button would do right now, or nothing. */
  offer(key: string, does: string | null) {
    this.take.classList.toggle('on', !!does);
    if (!does) return;
    this.takeKey.textContent = key;
    this.takeName.textContent = does;
  }

  hideBanner() {
    this.banner.classList.add('hidden');
  }
}
