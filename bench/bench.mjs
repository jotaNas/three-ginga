import { Ginga } from '../src/index.js';
import { mannequin } from '../test/mannequin.mjs';

// Packed crowd: neighbours stand 45 cm apart, so every one of them is touching somebody.
for (const count of [2, 10, 22, 50, 100]) {
  const ginga = new Ginga();
  const side = Math.ceil(Math.sqrt(count));
  for (let i = 0; i < count; i++) ginga.add(mannequin()).model.position.set((i % side) * 0.45, 0, Math.floor(i / side) * 0.45);
  for (let i = 0; i < 120; i++) ginga.update(1 / 60);
  const start = performance.now();
  for (let i = 0; i < 300; i++) ginga.update(1 / 60);
  console.log(`${String(count).padStart(3)} characters  ${((performance.now() - start) / 300).toFixed(2)} ms per frame`);
}
