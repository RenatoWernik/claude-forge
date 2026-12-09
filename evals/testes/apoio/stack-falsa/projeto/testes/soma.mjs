import { soma } from '../lib/soma.mjs';

export function somaDeDois() {
  if (soma(2, 3) !== 5) throw new Error('soma(2, 3) !== 5');
}
