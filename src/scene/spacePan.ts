import { MOUSE } from 'three';
import type { OrbitControls } from 'three-stdlib';

const panPresses = new WeakSet<Event>();
export const isSpacePanPress = (event: Event) => panPresses.has(event);

/** OrbitControls chooses its drag mode on pointerdown, before the first move. */
export function installSpacePan(getControls: () => OrbitControls | null, armed: () => boolean, consume: () => void) {
  let active: { ctrl: OrbitControls; el: HTMLElement; down: PointerEvent; buttons: OrbitControls['mouseButtons']; left: MOUSE | undefined; damping: boolean } | null = null;

  function finish(cancel: boolean) {
    if (!active) return;
    const { ctrl, el, down, buttons, left, damping } = active;
    active = null;
    buttons.LEFT = left;
    ctrl.enableDamping = damping;
    if (cancel) {
      // Restoring LEFT alone doesn't end the mode latched inside OrbitControls.
      el.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: down.pointerId, pointerType: down.pointerType }));
    }
  }
  function down(e: PointerEvent) {
    const ctrl = getControls(), el = ctrl?.domElement;
    if (active || !ctrl?.enabled || !ctrl.enablePan || !el || e.button !== 0 || !e.isPrimary ||
        (e.pointerType !== 'mouse' && e.pointerType !== 'pen') || !(e.target instanceof Node) || !el.contains(e.target) || !armed()) return;
    active = { ctrl, el, down: e, buttons:ctrl.mouseButtons, left: ctrl.mouseButtons.LEFT, damping: ctrl.enableDamping };
    // OrbitControls inverts ROTATE/PAN when a keyboard modifier is present.
    ctrl.mouseButtons.LEFT = e.shiftKey || e.ctrlKey || e.metaKey ? MOUSE.ROTATE : MOUSE.PAN;
    if (ctrl.enableDamping) {
      // Discard any residual orbit without applying its future endpoint to the new pan.
      const eye = ctrl.object.position.clone(), pivot = ctrl.target.clone();
      ctrl.enableDamping = false; ctrl.update();
      ctrl.object.position.copy(eye); ctrl.target.copy(pivot); ctrl.update();
    }
    el.setPointerCapture?.(e.pointerId);
    panPresses.add(e);
  }
  function move(e: PointerEvent) {
    if (active && e.pointerId === active.down.pointerId &&
        (e.clientX !== active.down.clientX || e.clientY !== active.down.clientY)) consume();
  }
  function up(e: PointerEvent) {
    if (active?.down.pointerId !== e.pointerId) return;
    if (e.type !== 'pointerup') consume();
    finish(e.type === 'lostpointercapture');
  }
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('lostpointercapture', up, true);
  return {
    cancel: () => finish(true),
    dispose() {
      finish(true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('lostpointercapture', up, true);
    },
  };
}
