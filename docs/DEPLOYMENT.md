# Развёртывание и обновление

Кавычки в примерах подходят для PowerShell, cmd и bash.

## 1. BotFather

1. Откройте [@BotFather](https://t.me/BotFather) → **@WardoraBot** → **Serverless** и включите его.
2. **Serverless → CLI Access → Access token** — скопируйте токен вида `app<id>:<secret>`. Это не обычный токен бота. Никому его не пересылайте, в том числе в чат с ассистентом.

Режим приватности, команды и описание вручную настраивать не нужно: это делает `tasks/setup`. Картинки и ссылка на политику задаются вручную, см. «Профиль бота».

## 2. Первый запуск

```bash
npm install
npx tgcloud login
npx tgcloud push
npx tgcloud migrate
```

- `login` спросит токен и сохранит его в `.tgcloud/` (папка исключена из Git).
- `push` напечатает адрес панели `https://app<id>.tgcloud.ai/`.
- `migrate` покажет 27 новых таблиц со статусом safe. Прочитайте список и подтвердите.

Если бот раньше работал с другим кодом Serverless, сначала выполните `npx tgcloud pull` в отдельной папке: `push` заменит развёрнутые модули.

Узнайте свой User ID: отправьте боту `/start`, выберите язык, затем `/id`. Потом выполните:

```bash
npx tgcloud run tasks/setup "{ superAdminId: 123456789, miniAppUrl: 'https://app123.tgcloud.ai/' }"
npm run diagnostics
```

`setup` можно запускать повторно. Он включает получение всех сообщений групп (`can_read_all_group_messages`); если этого не нужно, добавьте `privacy: false`. Группы, куда бот был добавлен раньше, могут получить новую настройку только после повторного добавления бота.

Укажите тот же адрес в BotFather как URL Mini App. Кнопку меню `setup` уже установил.

### Профиль бота

`setup` сам задаёт имя, короткое описание, описание и команды на трёх языках: английский по умолчанию, узбекский и русский отдельно. Тексты лежат в словарях (`bot.name`, `bot.short`, `bot.description`, `cmd.*`). Правка текста в BotFather будет заменена при следующем запуске `setup`. Если в ответе `name` не `ok`, Telegram ограничил частую смену имени: повторите позже.

Один запуск ограничен 3 секундами. Если `setup` завершился с `Wall timer exceeded`, настройте языки по одному (PowerShell):

```powershell
'default','en','ru','uz' | % { npx.cmd tgcloud run tasks/setup "{ lang: '$_' }" }
```

Вручную в BotFather → **Edit Bot** задаются:

- **Botpic** и **Description Picture** (640×360);
- **Privacy Policy**: `https://app<id>.tgcloud.ai/privacy.html`.

Перед публикацией замените `SUPPORT_USERNAME` в `miniapp/privacy.html` на контакт для обращений: без этого `npm run check` не пройдёт. Сроки хранения на этой странице должны совпадать с `cleanup()` в `tgcloud/lib/core/sweep.js`.

## 3. Проверка

```bash
npx tgcloud webhook      # должно быть in sync
npx tgcloud tasks        # расписания sweep, reports, cleanup
```

Создайте тестовую супергруппу и канал и пройдите ручные сценарии из [TEST_REPORT.md](TEST_REPORT.md). До этого не подключайте рабочие сообщества.

## 4. Обновление

```bash
npm run deploy           # проверка, тесты, push
npx tgcloud migrate      # только если менялся tgcloud/schema.js
```

- `push` не меняет базу. Добавления применяются вместе, удаления подтверждаются по одному.
- Новые столбцы делайте необязательными или со значением по умолчанию.
- Если `push` отклонён из-за чужого развёртывания: `npx tgcloud fetch`, `npx tgcloud diff`, затем `pull`. `--force` перезапишет чужую работу.

**Откат.** Переключитесь на предыдущий тег Git и выполните `npx tgcloud push`. Добавленные таблицы старому коду не мешают.

## 5. CI

Передайте токен переменной окружения `TGCLOUD_TOKEN` (секрет GitHub Actions) и выполните `npm ci && npm run deploy`. `migrate` в CI не запускайте без проверки человеком.

## Если что-то не работает

| Признак | Что проверить |
|---|---|
| Бот не отвечает | `npx tgcloud webhook sync` |
| Бот не видит группы | Выполнен ли `tasks/setup`: без него группы не регистрируются |
| Ошибка `no such table` | `npx tgcloud migrate` |
| Нет сообщений о вступлении | Бот должен быть администратором |
| Не выходят публикации | `npx tgcloud tasks`; статус и причина — в календаре панели |
| Ошибки `TASK_NOT_FOUND` | Нужен полный `npx tgcloud push`, без перечисления файлов |
