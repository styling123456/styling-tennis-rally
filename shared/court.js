export const COURT = Object.freeze({ halfWidth: 4.115, doubles: 5.485, halfLength: 11.885, serviceLine: 6.4, netHeight: 0.914, playerX: 5.75, playerNear: 0.75, playerFar: 13.25 });
export const STEP = 1 / 30;
export const modes = ['quick', 'training', 'tour', 'online'];
export const surfaces = ['hard', 'grass', 'clay', 'desert', 'coast', 'moon'];
export const difficulties = ['beginner', 'club', 'expert'];
export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const sideSign = side => side === 0 ? 1 : -1;
export function playerPosition(side, x, z) {
  const sign = sideSign(side);
  return { x: clamp(x, -COURT.playerX, COURT.playerX), z: sign * clamp(sign * z, COURT.playerNear, COURT.playerFar) };
}
