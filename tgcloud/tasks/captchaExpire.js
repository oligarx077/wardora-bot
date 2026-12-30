import { task } from '../lib/core/runtime.js';
import { failCaptcha } from '../lib/moderation/captcha.js';

export default task('captchaExpire', ({ id }) => failCaptcha(id));
