# Wardora — универсальный Telegram-бот

Управление группами, супергруппами и каналами: защита от спама, рекламы, флуда и рейдов, CAPTCHA, жалобы, приветствия, автоответы, публикации, статистика и панель управления Mini App. Языки: узбекский (латиница), русский, английский.

Всё работает на **Telegram Serverless**: код, база, очередь задач, расписания и хостинг панели. Внешних серверов, баз, CDN и API нет.

> **Состояние.** Код написан и проверен локально на имитации SDK. На серверах Telegram проект ещё не запускался: для этого нужен ваш токен доступа. Что проверено и что осталось — [docs/TEST_REPORT.md](docs/TEST_REPORT.md).

## Быстрый старт

Нужен Node.js 22.15 или новее (сам CLI работает с 18, тестам нужна более новая версия).

```bash
npm install
npm test                 # локальные тесты
npx tgcloud login        # CLI Access token из BotFather
npx tgcloud push         # код, расписания, Mini App
npx tgcloud migrate      # создание таблиц
npx tgcloud run tasks/setup "{ superAdminId: ВАШ_USER_ID, miniAppUrl: 'https://appXXXX.tgcloud.ai/' }"
npm run diagnostics      # проверка среды на платформе
```

Подробно, с настройкой BotFather: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Документы

| Документ | О чём |
|---|---|
| [docs/FEASIBILITY.md](docs/FEASIBILITY.md) | Таблица технической реализуемости модулей |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Архитектура, база данных, матрица функций по типам чатов |
| [docs/LIMITATIONS.md](docs/LIMITATIONS.md) | Ограничения и принятые решения |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | BotFather, развёртывание, обновление, откат |
| [docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md) | Руководство администратора сообщества |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | Результаты тестов и сценарии ручной проверки |
| [docs/schema.sql](docs/schema.sql) | Структура базы (справочно) |
| [AGENTS.md](AGENTS.md) | Правила дальнейшей разработки |

## Команды проекта

| Команда | Действие |
|---|---|
| `npm test` | Автоматические тесты |
| `npm run check` | Правила среды, импорты, отсутствие секретов и внешних ресурсов |
| `npm run preview` | Панель локально с тестовыми данными в памяти: http://localhost:8787/?user=1 |
| `npm run deploy` | Проверка, тесты и `tgcloud push` |
| `npm run migrate` | Применение изменений схемы с подтверждением |
| `npm run status` | Отличия от развёрнутой версии |

## Структура

```
tgcloud/            разворачивается на платформе
  schema.js         27 таблиц
  handlers/         8 типов обновлений
  endpoints/        13 функций для Mini App
  tasks/            11 фоновых задач
  lib/core/         реестр модулей, права, сообщества, журнал, ошибки
  lib/moderation/   нормализация, детекторы, санкции, CAPTCHA, команды, жалобы
  lib/publishing/   публикации, автоответы, шаблоны
  lib/analytics/    счётчики, отчёты, CSV
  lib/media/        библиотека файлов и закладки
  lib/bot/          личное меню, группы, каналы
  lib/localization/ словари uz, ru, en
miniapp/            панель; отдаётся как есть, сборка не нужна
tests/              тесты и имитация SDK
```
