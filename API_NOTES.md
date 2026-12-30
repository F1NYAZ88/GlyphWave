# Контракты GlyphWave

Сверено с [документацией Яндекс ID](https://yandex.ru/dev/id/doc/ru/codes/screen-code-oauth) и [MarshalX/yandex-music-api, f54eaa4](https://github.com/MarshalX/yandex-music-api/tree/f54eaa475d89d8e694c84c83df64e4acd20ee43d/yandex_music). В частности, см. _client/device_auth.py, _client/rotor_sessions.py, _client/radio.py, _client/wave.py, _client/tracks.py, utils/sign_request.py и download_info.py. Реализация находится в `src-tauri/src/ym_api`. Протоколы проверены локально на фикстурах. Живой аккаунт при разработке не использовался.

## Яндекс ID

База `https://oauth.yandex.ru`. Оба POST используют application/x-www-form-urlencoded. Ответы OAuth идут без обёртки. Rust вызывает `request_device_code` и `poll_device_token` из [yamuse 0.3.2](https://docs.rs/yamuse/0.3.2/yamuse/struct.Client.html) через отдельный клиент без пользовательского токена и без HTTP-перенаправлений. Модули загрузки музыки и realtime этой библиотеки отключены.

По умолчанию используются встроенные параметры `DeviceAuthOptions`. В config.rs оставлено необязательное переопределение для разработчиков. Только если одновременно заданы непустые `GLYPHWAVE_CLIENT_ID` и `GLYPHWAVE_CLIENT_SECRET`, используется эта пара.

| Запрос | Поля формы | Читаемые поля ответа |
|---|---|---|
| POST /device/code | client_id, device_id (постоянный UUID без дефисов), device_name | device_code, user_code, verification_url, interval, expires_in |
| POST /token | grant_type=device_code, code=device_code, client_id, client_secret | access_token либо error, в том числе authorization_pending |

В WebView не передаются device_code, client_secret или полученный access_token. При ручном вводе поле очищается после отправки в Rust. Для подтверждения разрешены только https://ya.ru/device и https://oauth.yandex.ru/device. Кнопка открывает проверенный адрес из ответа сервера. Опрос выполняется в Rust с интервалом сервера, не чаще раза в три секунды. Временные сбои увеличивают задержку. Отмена привязана к идентификатору попытки и прерывает ожидание, включая проверку профиля до сохранения.

Проверка на сервере Яндекса без входа пользователя прошла. В ответе были https://ya.ru/device, время действия 300 секунд и интервал 5 секунд. Первый запрос токена вернул authorization_pending. Эти значения берутся из ответа. Для повторной проверки из src-tauri выполните `cargo test live_device_pending -- --ignored` без переопределений клиента. Тест не выводит коды и не записывает токен. Получение подтверждённого токена и открытие библиотеки требуют проверки с аккаунтом.

## Музыка

База `https://api.music.yandex.net`. Заголовки `Authorization: OAuth <access_token>`, `X-Yandex-Music-Client: YandexMusicAndroid/24023621`, `Accept-Language: ru`. Таблицы показывают поля внутри JSON result. ID могут быть числами и строками. Для HTTP 401 при запросах Музыки удаляется сохранённая авторизация. Ошибки сети, HTTP 429 и 5xx допускают до двух повторов с увеличением задержки. После неопределённого ответа на POST возможна повторная доставка события.

| Метод и путь | Параметры | Ответ |
|---|---|---|
| GET /account/status | — | account.uid, account.displayName или login, plus.hasPlus |
| GET /users/{uid}/playlists/list | — | массив {kind,title,cover} |
| GET /users/{uid}/playlists/{kind} | — | tracks[].id в порядке плейлиста |
| GET /users/{uid}/{likes или dislikes}/tracks | — | library.tracks[].id |
| POST /tracks | форма с повторяющимся track-ids, по 50 ID при прокрутке | массив треков, порядок восстанавливается по ID |
| POST /users/{uid}/{likes или dislikes}/tracks/{add-multiple или remove} | форма track-ids с одним ID | revision или "ok" |
| GET /search | text, type=all, page=0 | tracks.results, artists.results, albums.results |
| GET /artists/{id}/tracks | page с нуля, page-size=50 | tracks[] |
| GET /albums/{id}/with-tracks | — | volumes[][] |

Трек содержит id, title, artists[].name, durationMs и данные обложки. Списки ID запрашиваются целиком, метаданные — по мере открытия страниц и запуска треков.

## Обложки

С версии 0.1.2 Rust собирает адреса из coverUri, cover.uri, cover, ogImage и cover.itemsUri[0] трека и его альбомов. Если краткая карточка текущего трека не содержит обложки, плеер дополнительно запрашивает его через POST /tracks. При открытии альбома используется также его собственная обложка.

Команда load_artwork выполняет HTTPS GET без OAuth и перенаправлений. С версии 0.1.3 разрешён также `music-avatars.music.yandex.net`, который возвращает каталог для coverUri и ogImage. Сохранена поддержка хостов avatars и avatars.mds Яндекса. Для шаблона %% или %25%25 сначала запрашивается 400x400, затем запасной вариант 200x200. Ответы ограничены 2 МБ, проверяется сигнатура JPEG, PNG, GIF или WebP. WebView получает байты через IPC и показывает их с локального blob-адреса. Кэш изображений находится в оперативной памяти.

Проверка загрузки публичной обложки без входа выполняется из src-tauri командой `cargo test live_artwork -- --ignored`.

## Rotor

POST отправляются в application/json.

| Метод и путь | Тело или query | Ответ |
|---|---|---|
| GET /rotor/wave/settings | seeds=user:onyourwave | settingRestrictions.{moodEnergy,language,diversity}.possibleValues[] с name, value и необязательным serializedSeed, blocks[].items[] |
| GET /rotor/stations/list | language=ru | массив station с id.type, id.tag и name |
| POST /rotor/station/user:onyourwave/settings3 | type=rotor, moodEnergy, diversity, language для параметров без serializedSeed | "ok" |
| POST /rotor/session/new | seeds[], queue=[], includeTracksInResponse=true, interactive=true | radioSessionId, batchId, sequence[].track |
| POST /rotor/session/{radioSessionId}/tracks | queue[] с ID недавних и ожидающих воспроизведения треков | batchId, sequence[].track, возможны terminated или unknownSession |
| POST /rotor/session/{radioSessionId}/feedback | объект ниже | объект подтверждения |

По умолчанию используется seed `user:onyourwave`. При выборе жанра или занятия используется `type:tag`. К нему добавляются serializedSeed выбранных настроек. При отсутствии serializedSeed запись через settings3 может изменить настройки волны на других устройствах. Следующая партия запрашивается, когда после текущего осталось до трёх треков. В очереди каждый трек хранит собственные session и batch.

```json
{"batchId":"b","event":{"type":"trackFinished","timestamp":"2026-01-01T10:00:00.000Z","trackId":"42","totalPlayedSeconds":87.25}}
```

radioStarted добавляет верхнее поле from со значением radio-web и не содержит trackId. Остальные события передают trackId. Для trackFinished, skip и dislike учитывается фактически проигранное время без пауз, буферизации и переходов по шкале. Также отправляются trackStarted, like, unlike и undislike. Изменения коллекции выполняются отдельно.

## Аудио и текст

| Запрос | Ожидаемые данные |
|---|---|
| GET /tracks/{id}/download-info | массив codec, bitrateInKbps, preview, downloadInfoUrl |
| GET downloadInfoUrl | XML с host, path, ts и s |
| GET https://{host}/get-mp3/{digest}/{ts}{path} | поток CDN, при поддержке Range частичный ответ 206 |
| GET /tracks/{id}/lyrics | параметры format=LRC или TEXT, timeStamp (Unix в секундах), sign. В ответе downloadUrl |
| GET downloadUrl | строки UTF-8 |
| GET /tracks/{id}/supplement | lyrics.fullLyrics или lyrics.lyrics |

Для XML используется алгоритм совместимости из download_info.py. digest — MD5 в нижнем hex от конкатенации публичной соли протокола, path без начального слеша и s. Сначала пробуется FLAC, затем AAC/MP3 по убыванию битрейта. Только полные варианты, возвращённые download-info. Доступность FLAC этим способом не гарантирована. При неподдерживаемом формате WebView2 переключается на следующий вариант, затем на другой трек. Нет расшифровки защищённых форматов.

Подпись lyrics — Base64 от HMAC-SHA256 строки из числового trackId без альбома и timeStamp. В config.rs указан опубликованный в utils/sign_request.py параметр совместимости Android. Он не даёт прав пользователя. Для CDN, XML и текста заголовок OAuth не отправляется. Аудио в WebView поступает по http://127.0.0.1:{port}/{uuid}. Прокси принимает только зарегистрированные пути, пробрасывает Range, If-Range, статус, Content-Range, Accept-Ranges, Content-Type, Content-Length, ETag и Last-Modified, не сохраняет поток.

## Восстановление соединения с версии 0.1.4

Сетевые ошибки, обрыв тела ответа и HTTP 408, 429, 5xx считаются временными. После коротких повторов в Rust интерфейс ждёт 2, 4, 8, 16, затем 30 секунд между запросами. Событие online ускоряет ожидающую попытку. HTTP 401 от API требует повторного входа. Программа сохраняет настройки сети Windows.

Локальная команда `stream_failure({ key })` возвращает признак обрыва для пути текущего потока. Она нужна, когда WebView2 сообщает об ошибке формата после сетевого сбоя CDN. Плеер заново запрашивает ссылку при обрыве или отсутствии прогресса 15 секунд и восстанавливает позицию после получения метаданных. Повторное открытие потока сохраняет batchId, таймер прослушивания и состояние trackStarted. Сбои сети при отправке feedback могут приводить к повторной доставке одного события с исходной меткой времени, если предыдущий ответ потерялся.

## Что требует живой проверки

1. Подтвердить код в Яндекс ID и проверить профиль, Плюс, восстановление после перезапуска, выход и 401. Проверить отмену кода и запасной ручной вход.
2. Открыть длинный плейлист, проверить вторую страницу, взаимное снятие оценок на сервере, поиск и карточки. Проверить качество и перемотку, включая отказ CDN, а также треки с LRC, обычным текстом и без него.
3. Послушать несколько партий волны. Сверить допустимые seeds, применимость settings3, queue и доставку событий на треках из разных партий. Убедиться, что пауза и перемотка не увеличивают totalPlayedSeconds.
