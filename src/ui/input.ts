/** Keyboard + mouse, with pointer lock when the browser allows it. */
export class Input {
  readonly keys = new Set<string>();
  lmb = false;
  rmb = false;
  locked = false;
  mouseSeen = false;
  absX = 0.5;
  absY = 0.5;
  onLockChange: ((locked: boolean) => void) | null = null;
  private dx = 0;
  private dy = 0;
  private readonly el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.lmb = false;
      this.rmb = false;
    });
    document.addEventListener('mousemove', (e) => {
      if (this.locked) {
        // Some browsers emit a huge spike right after locking.
        this.dx += Math.max(-150, Math.min(150, e.movementX));
        this.dy += Math.max(-150, Math.min(150, e.movementY));
      }
      this.absX = e.clientX / window.innerWidth;
      this.absY = e.clientY / window.innerHeight;
      this.mouseSeen = true;
    });
    el.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.lmb = true;
      if (e.button === 2) this.rmb = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.lmb = false;
      if (e.button === 2) this.rmb = false;
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      this.onLockChange?.(this.locked);
    });
  }

  requestLock() {
    try {
      const r = this.el.requestPointerLock() as unknown;
      if (r instanceof Promise) r.catch(() => {});
    } catch {
      /* pointer lock unavailable: absolute mouse mode is used instead */
    }
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  consume() {
    const d = { dx: this.dx, dy: this.dy };
    this.dx = 0;
    this.dy = 0;
    return d;
  }

  down(code: string) {
    return this.keys.has(code);
  }
}
