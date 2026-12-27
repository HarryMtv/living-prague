/** CLI helper to pre-download all configured `.glb` landmarks for the active `CITY`. */
import { CITY } from '../shared/city.ts';
import { tilesDir } from '../server/src/core/load.ts';
import { syncLandmarks } from '../server/src/core/landmarks.ts';

const res = await syncLandmarks(tilesDir(), CITY.id);
console.log(`Landmarks ready for ${CITY.id}: ${res.total} total (${res.downloaded} downloaded, ${res.failed} failed)`);
if (res.failed > 0) process.exit(1);
