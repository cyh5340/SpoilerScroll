// Runs both real models on labelled title pairs and reports which the matching rule gets right.
// Downloads the models (~140 MB) on first run; cached in node_modules/.cache. Run: npm run calibrate
import { pipeline } from '@huggingface/transformers';
import { words } from '../dist/match.mjs';
import { MODELS, semanticHit } from '../dist/semantic.mjs';

// [post title, history title, should match]. Same story in other words should; same topic, different story should not.
const pairs = [
 ['iPhone 18 launch: everything Apple announced', "Apple's new phone revealed at September event", true],
 ['Taylor Swift announces new album release date', 'Taylor Swift reveals next record coming in October', true],
 ['Who dies in the Game of Thrones finale', 'Game of Thrones series finale recap: the deaths explained', true],
 ['Fed raises interest rates by a quarter point', 'Federal Reserve hikes rates 0.25%', true],
 ['Stranger Things season 5 ending explained', 'What happened at the end of Stranger Things 5', true],
 ['Lakers beat Celtics in overtime thriller', 'Celtics fall to Los Angeles in OT', true],
 ['SpaceX Starship reaches orbit for first time', 'Starship makes it to orbit on latest test flight', true],
 ['Man United sign new striker', 'Manchester United confirm new forward signing', true],
 ['Oscars 2026: full list of winners', 'Every Academy Award winner this year', true],
 ['How to cook rice in a rice cooker', 'Apple announces its Welcome Home event', false],
 ['Apple stock falls after earnings miss', 'Apple pie recipe for beginners', false],
 ['Best hiking trails in Colorado', 'Colorado governor signs new budget bill', false],
 ['Python 3.14 release notes', 'Ball python care guide for new owners', false],
 ['Lakers beat Celtics in overtime thriller', 'Fed raises interest rates by a quarter point', false],
 ['Stranger Things season 5 ending explained', 'Stranger Things season 5 cast interview', false],
 ['iPhone 18 launch: everything Apple announced', 'iPhone 17 review: still great a year later', false],
 ['Taylor Swift announces new album release date', 'Taylor Swift concert traffic closes roads', false],
];
const multilingualPairs = [
 ['苹果发布iPhone 18', 'Apple unveils iPhone 18', true],
 ['Le nouveau iPhone 18 dévoilé par Apple', 'Apple unveils iPhone 18', true],
 ['La Fed sube los tipos de interés', 'Federal Reserve hikes rates 0.25%', true],
 ['苹果发布iPhone 18', 'Best hiking trails in Colorado', false],
];
for (const [key, info] of Object.entries(MODELS)) {
  const extract = await pipeline('feature-extraction', info.id, { dtype: 'q8' });
  let right = 0;
  const set = key === 'multilingual' ? [...pairs, ...multilingualPairs] : pairs;
  console.log(`\n${info.label} (${info.id}), threshold ${info.threshold}`);
  for (const [a, b, expected] of set) {
    const [u, v] = (await extract([a, b], { pooling: 'mean', normalize: true })).tolist();
    const similarity = u.reduce((sum, x, i) => sum + x * v[i], 0);
    const shared = [...words(b)].filter(w => words(a).has(w)).length;
    const got = semanticHit(similarity, shared, key, 'balanced');
    if (got === expected) right++;
    console.log(`${got === expected ? 'ok  ' : 'MISS'} ${similarity.toFixed(2)} shared=${shared} ${expected ? 'match   ' : 'no match'} ${a} | ${b}`);
  }
  console.log(`${right}/${set.length} right`);
}
