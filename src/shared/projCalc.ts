// Exact 1:1 port of projCalc.pyc
import { SHAPE_DIAMOND, SHAPE_STAR } from './protocol.ts';

export const COST_DAMAGE = 0.35;
export const COST_EXPLOSION = 50;
export const COST_FACTOR_RADIUS = 0.2;
export const COST_FACTOR_SPEED = 0.08;

export function myord(char: string | undefined): number {
  if (!char || char.length === 0) return 0;
  const o = char.charCodeAt(0) - 48;
  if (o < 0) return 0;
  if (o > 9) return 9;
  return o;
}

export function getProjectileShapeFromDesc(desc: string): number {
  return desc[0] === 'S' ? SHAPE_STAR : SHAPE_DIAMOND;
}

export function getProjectileDamageFromDesc(desc: string): number {
  return myord(desc[1]) * 10 + myord(desc[2]);
}

export function getProjectileRadiusFromDesc(desc: string): number {
  return myord(desc[3]) * 0.1;
}

export function getProjectileGravityFromDesc(desc: string): number {
  return myord(desc[4]) * 0.1 - 0.5;
}

export function getProjectileExplodeFromDesc(desc: string): number {
  if (desc[5] === 'X') return -1;
  return myord(desc[5]) * 10;
}

export function getProjectileSpreadFromDesc(desc: string): [number, number] {
  return [myord(desc[6]) * 0.087, myord(desc[7]) * 0.08];
}

export function getProjectileNumberFromDesc(desc: string): number {
  return myord(desc[8]);
}

export function getProjectileSpeedFromDesc(desc: string): number {
  return myord(desc[9]) * 3;
}

export function getProjectileColorFromDesc(desc: string): [number, number, number] {
  return [
    myord(desc[10]) * 0.1,
    myord(desc[11]) * 0.1,
    myord(desc[12]) * 0.1,
  ];
}

export function getProjectileCostFromDesc(desc: string): number {
  const dmg = getProjectileDamageFromDesc(desc);
  let cost = COST_DAMAGE * dmg;
  cost *= Math.pow(Math.max(dmg, 0.0001), 0.15);
  cost *= 1 + getProjectileRadiusFromDesc(desc) * COST_FACTOR_RADIUS;
  cost *= 1 + getProjectileSpeedFromDesc(desc) * COST_FACTOR_SPEED;
  cost *= getProjectileNumberFromDesc(desc);
  if (getProjectileExplodeFromDesc(desc) !== -1) {
    cost += COST_EXPLOSION * getProjectileNumberFromDesc(desc);
  }
  return cost;
}
