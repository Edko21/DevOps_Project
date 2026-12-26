# Invenstory — DevOps проект

Invenstory управлява материали, доставки и поръчки в склад. React интерфейсът
изпраща заявки до C++ HTTP API. Сървърът предоставя и статичните файлове,
затова браузърът използва един адрес. При потвърждаване на поръчка системата
резервира материалите и записва промяната в SQLite.

## Стартиране с Docker

От корена на репото, при работещ Docker с Linux контейнери и свободен порт
8080, изпълни следното в PowerShell.

```powershell
docker compose up --build --detach --wait
curl.exe --fail http://127.0.0.1:8080/api/health
```

Отвори [склада](http://127.0.0.1:8080). При успешна проверка API връща
`status: ok`. За демонстрация добави вид материал през настройките.
Изпълни `docker compose down`, после `docker compose up -d --wait` и провери
дали видът присъства. SQLite файлът е в отделен volume на `/app/data`.
Един процес държи базата отворена за запис.

Compose публикува услугата само на локалния компютър. Команди за логове,
спиране и настройка на адреса има в [Docker инструкциите](DOCKER.md).

## Как промяната стига до GHCR

[Inventory CI](.github/workflows/main.yml) се стартира при push, pull request
или ръчно от Actions. Всеки job получава отделна Ubuntu машина.

1. Docker компилира React и C++, изпълнява C++ тестовете за складовата логика,
   frontend тестовете и HTTP интеграционните тестове с временна SQLite база.
2. Compose стартира построения image. CI проверява отговора на
   `/api/health` и дали началната страница съдържа React root елемента.
3. Trivy проверява зависимостите и конфигурацията в репото, а след това
   пакетите в готовия image. Находка HIGH или CRITICAL спира този job.
4. Успоредно с build-а Snyk проверява двата npm lock файла, включително
   зависимостите за разработка. HIGH или CRITICAL спира проверката.
   SonarQube Cloud анализира кода на frontend-а и C++ приложението чрез
   компилационната база от CMake. Job-ът изчаква резултата от quality gate.
   Markdownlint проверява форматирането на този README.
5. При успешни проверки и push към `main`, job-ът `publish` зарежда
   проверения image от временен Actions artifact и го качва в GHCR.
   Само този job има право `packages: write`. В Summary се виждат тагът
   `ghcr.io/edko21/devops_project:sha-<commit-sha>` и digest-ът.

## Настройка на проверките

Импортирай `Edko21/DevOps_Project` като отделен проект в SonarQube Cloud,
избери анализ чрез GitHub Actions и изключи Automatic Analysis, ако е включен.
Проектът трябва да поддържа анализ на C/C++. В GitHub отвори **Settings →
Secrets and variables → Actions** и настрой следните стойности.

| Вид | Име | Стойност |
| --- | --- | --- |
| Secret | `SNYK_TOKEN` | Snyk токен с достъп за проверка на зависимости |
| Secret | `SONAR_TOKEN` | Токен за анализ на този Sonar проект |
| Variable | `SONAR_ORGANIZATION` | Ключът на организацията в Sonar |
| Variable | `SONAR_PROJECT_KEY` | Ключът на проекта за Inventory |

При липсващи настройки проверките за основния клон се провалят и
публикуването изчаква успешно изпълнение. При PR от fork и при изпълнение от
Dependabot Snyk и Sonar се пропускат, за да останат токените в доверената
среда. Build, тестовете, Trivy и markdownlint продължават да работят.

При провал отвори съответния job в [Actions][actions]. За зависимост с
уязвимост прегледай засегнатата версия и препоръчаната поправка, обнови
зависимостта и пусни отново тестовете. За провален Sonar quality gate
отвори отчета от стъпката за анализ.

## Следващ етап

Предстои deployment в Kubernetes с проверения GHCR digest, постоянен volume
за SQLite и проверка, че записите оцеляват след подмяна на pod-а.

[actions]: https://github.com/Edko21/DevOps_Project/actions
