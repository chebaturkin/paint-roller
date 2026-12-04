# Валик

Аркада с печатным валиком. Прижми и веди его за меткой. За 12 секунд напечатается плакат «Орбита», «Сигнал» или «Прилив». Чистота полей и полнота оттиска определяют оценку. Плакат можно скачать в PNG, а тот же тираж повторить одним нажатием.

[Веб-демо](https://chebaturkin.github.io/paint-roller/) · [Бот в Telegram](https://t.me/PaintRollerBot) · [Механика и референсы](docs/design.md)

[![Стартовый экран «Валика» с плакатом «Орбита» и кнопкой начала печати](docs/valik-preview.jpg)](https://chebaturkin.github.io/paint-roller/)

[Позиционирование](docs/positioning.md) · [Дизайн-система](docs/design-system.md) · [Карточка Telegram](docs/telegram/README.md)

## Управление

На телефоне прижми палец к станку и веди валик за рамкой. На компьютере используй мышь или удерживай пробел и двигай валик стрелками. При сворачивании приложения раунд встаёт на паузу. Клавиша Escape ставит раунд на паузу и возобновляет его.

## Вызов друга

В Telegram ссылка передаёт серверный идентификатор оттиска. Друг получает тот же плакат и ту же траекторию. После завершения сервер пересчитывает оценку и показывает результат друга рядом с завершённым результатом автора вызова. Автор может проверить ответ по кнопке под ссылкой. Ссылка действует 30 дней после создания или повторной отправки.

Активация засчитывается после первого завершённого раунда пользователя, открытого через подписанное Telegram-приглашение другого игрока. Повторный запуск, самоприглашение и раунд без достаточного числа проводок не засчитываются. Telegram проверяет подлинность сессии. Сервер хранит только числовой идентификатор Telegram, параметры раунда и оценки. Профили, контакты и траектории не сохраняются.

Веб-демо передаёт лист и показанную оценку в обычной ссылке. В Telegram WebView этот режим тоже помечен как демо. Он не использует API и не учитывает активации.

## Проверка и сборка

Требуется Node.js 22.13+.

```sh
npm ci
npm run dev
npm test
npx playwright install chromium webkit
npm run test:browser
npm run build
```

Сборка лежит в `dist/`. GitHub Actions публикует её на GitHub Pages.

## Telegram на Node.js и SQLite

Для запуска на обычном HTTPS-хосте нужен Node.js 22.13+ и постоянный диск для SQLite. Укажи `TELEGRAM_BOT_TOKEN` через защищённые переменные хоста. По умолчанию сервер слушает `127.0.0.1:4181` и хранит SQLite в `.local/valik.sqlite`. `HOST`, `PORT` и `VALIK_DATABASE_PATH` переопределяют эти значения.

```sh
npm ci
npm run build
npm run start:node
```

Вариант с Docker использует тот же сервер и постоянный том `/data`.

```sh
docker build -t valik .
docker run --rm --name valik -p 127.0.0.1:4181:4181 \
  --env TELEGRAM_BOT_TOKEN --volume valik-data:/data valik
```

HTTPS-прокси должен отдавать страницу и `/api/action` на одном домене. После развёртывания укажи этот HTTPS-адрес как URL основного Mini App бота. Для проверки сыграй первым аккаунтом и отправь вызов на второй аккаунт, который ещё не завершал игру. Заверши раунд по ссылке, сверь тот же лист и обе оценки, затем проверь ответ с первого аккаунта.

Сервер принимает `POST /api/action` с JSON-полями `initData`, `action` и `data`. Он проверяет HMAC-подпись и время входа в Telegram. После часа открытое приложение нужно запустить заново. Пользователь и код запуска берутся из подписанного `initData`. Сервер рассчитывает оценку по переданной траектории и сохраняет завершённый результат в SQLite.

[Проверка данных Telegram](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)

## Telegram Serverless

`tgcloud/` содержит тот же расчёт, схему SQLite, endpoint `press` и обработчик `/start`. Для этого режима нужен доступ к Telegram Serverless. Команда `npm run deploy` вызывает `npm run build:telegram` и публикует версию для SDK Serverless.

```sh
npx tgcloud login
npm run deploy
npx tgcloud migrate --dry-run
npx tgcloud migrate --safe
npx tgcloud migrate --dry-run
```

Первый просмотр должен показать только добавление таблиц `runs` и `challenges` и их индексов. Последний должен подтвердить, что база соответствует выложенной схеме. Укажи HTTPS-адрес, который напечатал `tgcloud push`, как URL основного Mini App бота. Затем открой [игру в Telegram](https://t.me/PaintRollerBot?startapp), заверши раунд и отправь вызов на второй Telegram-аккаунт. Сыграй по ссылке на втором аккаунте и проверь, что исходный аккаунт видит ответ. Локальные учётные данные CLI находятся в `.tgcloud/`.

[Документация Telegram Serverless](https://core.telegram.org/bots/serverless/) · [Документация Telegram Mini Apps](https://core.telegram.org/bots/webapps)

## Права

Плакаты и знак созданы специально для игры. Шрифт Manrope распространяется по SIL Open Font License 1.1. Копия лицензии входит в `dist/assets/manrope-OFL.txt`. [Manrope](https://github.com/sharanda/manrope)
