import legacy from '../functions/send-sms.js';
import adapt from '../functions/lib/modern-adapter.js';

export default adapt(legacy.handler);
