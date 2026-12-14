import { serve } from './worker-client.js';
import { init, run } from './ranking.js';

serve(init, run);
