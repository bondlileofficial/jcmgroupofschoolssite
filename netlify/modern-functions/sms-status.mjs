import legacy from '../functions/sms-status.js';
import adapt from '../functions/lib/modern-adapter.js';

export default adapt(legacy.handler);
