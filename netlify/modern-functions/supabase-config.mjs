import legacy from '../functions/supabase-config.js';
import adapt from '../functions/lib/modern-adapter.js';

export default adapt(legacy.handler);
