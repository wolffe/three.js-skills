export const defaultActions = () => ({
  moveForward: ['KeyW', 'ArrowUp'],
  moveBack: ['KeyS', 'ArrowDown'],
  moveLeft: ['KeyA', 'ArrowLeft'],
  moveRight: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  interact: ['KeyE'],
  carry: ['KeyF'],
  stow: ['KeyG'],
  crouch: ['KeyC'],
  flashlight: ['KeyL'],
  device: ['KeyI'],
  tent: ['KeyT'],
  device: ['KeyI'],
});

/** Mutable action → key codes table; games rebind by assigning `map.actions.<action>`. */
export const createActionMap = () => ({ actions: defaultActions() });

/** @param {string} code */
export const codeLabel = (code) => {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Shift')) return 'Shift';
  return code;
};
