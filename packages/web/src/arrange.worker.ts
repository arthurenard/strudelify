import { serve } from './worker-client.js';
import { init, run } from './arrange.js';

serve(init, run);
