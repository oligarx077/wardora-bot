// Подменяет импорты sdk и sdk/db локальной имитацией. Это НЕ среда Telegram.
import { registerHooks } from 'node:module';
const url = new URL('./sdk.js', import.meta.url).href;
registerHooks({ resolve: (spec, ctx, next) => (spec === 'sdk' || spec.startsWith('sdk/') ? { url, shortCircuit: true } : next(spec, ctx)) });
