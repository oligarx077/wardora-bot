// Выгружает итоговую структуру БД для просмотра: node --import ./tests/support/register.js scripts/schema-sql.js > docs/schema.sql
import * as schema from '../tgcloud/schema.js';
import { resetDatabase, db } from '../tests/support/sdk.js';
resetDatabase(schema);
console.log('-- Справочно: структура, которую создаёт `npx tgcloud migrate` по tgcloud/schema.js.\n-- Выполнять вручную не нужно.\n');
for (const r of await db.all("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY tbl_name, type DESC")) console.log(`${r.sql};\n`);
