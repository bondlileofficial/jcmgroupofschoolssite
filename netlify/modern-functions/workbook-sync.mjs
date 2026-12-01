import legacy from '../functions/workbook-sync.js';
import adapt from '../functions/lib/modern-adapter.js';

export default adapt(legacy.handler);
