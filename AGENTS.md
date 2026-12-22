# Правила и план за новия DevOps проект

## Указания от потребителя

- Създаваме нов проект, който трябва да бъде деплойнат.
- Агентът НЕ може да създава Git commits, включително commit --amend.
- Агентът НЕ може да одобрява Pull Requests (Approve).
- Не заобикаляй тези забрани чрез API, CLI, браузър или друг агент.
- Подготвяй промените и проверките локално. Commits и одобряването на PR-и се извършват от потребителя.
- Избрано приложение: Invenstory (Inventory), с изходен проект в `D:\invenstory_system`: React frontend, C++ HTTP API и SQLite.
- GitHub repository: https://github.com/Edko21/DevOps_Project.git
- Средата за deployment предстои да бъде потвърдена. Не приемай учебното github-actions-katas за новия проект.
- Работи върху отделно копие за DevOps проекта; не променяй оригиналното приложение и не копирай реални складови данни, backups или release пакети в repository.

## Задължителни изисквания от Final project.pdf

- [ ] Цялостен автоматизиран процес за доставка на софтуер чрез pipelines.
- [ ] Процесът започва от Git repository.
- [ ] Покрити поне 7 от темите на курса, изброени по-долу.
- [ ] Задължителен Continuous Integration.
- [ ] Задължителен deployment към Kubernetes.
- [ ] Работещ цялостен процес и поне една тема, разработена в дълбочина (T-shaped или E-shaped решение).
- [ ] Конфигурацията и автоматизацията са като код, където е възможно.
- [ ] Документацията е част от решението.
- [ ] Проектът е индивидуален.

### Теми на курса

1. Phases of SDLC
2. Collaborate
3. Source control
4. Branching strategies
5. Building Pipelines
6. Continuous Integration
7. Continuous Delivery
8. Security
9. Docker
10. Kubernetes
11. Public Cloud
12. Infrastructure as code
13. Database changes

Cloud, Terraform и база данни не са поотделно задължителни. Последователността с Issue, feature branch, unit tests, linter, style check, SAST, Docker build, vulnerability scan, SQL deltas, registry push и rolling deployment е пример в PDF, а не списък от отделни задължителни компоненти.

## План за реализация

Следващите задачи са работен план за покриване на изискванията, а не допълнителни изисквания на преподавателя.

- [ ] Избор на малко приложение с ясна функционалност и автоматизирани тестове.
- [ ] Избор на repository, branching стратегия и Kubernetes среда.
- [ ] Описание на архитектурата и пътя от промяна в кода до работещо приложение.
- [ ] Реализация на приложението с health endpoint.
- [ ] Автоматизиран build и unit tests в CI.
- [ ] Проверки при Pull Request и ясни условия за успешен pipeline.
- [ ] Dockerfile и възпроизводим build на image.
- [ ] Публикуване на image в registry с уникален commit tag или digest.
- [ ] Проверки за сигурност и документирана политика кои резултати блокират процеса.
- [ ] Kubernetes манифести за Deployment и Service, health probes и resource requests/limits.
- [ ] Настройка на достъпа от delivery pipeline до Kubernetes и registry без secrets в repository.
- [ ] Автоматизиран deployment на същия image, който е проверен.
- [ ] Проверка на rollout и smoke test на деплойнатото приложение.
- [ ] Описана процедура за rollback и демонстрация на обновяване на приложението.
- [ ] Избор и разработване на deep dive тема, например Security или Kubernetes deployment.
- [ ] README с архитектура, prerequisites, локално стартиране, pipeline, deployment и troubleshooting.
- [ ] Таблица в документацията с поне 7 покрити теми и конкретни доказателства за всяка.
- [ ] Успешна демонстрация на целия процес от промяна в Git до Kubernetes.

Предложено покритие: Source control, Branching strategies, Building Pipelines, Continuous Integration, Continuous Delivery, Security, Docker и Kubernetes (8 теми). Покритието се потвърждава с реална реализация и документация.

## Подготовка за защита според PDF

- [ ] Запазен час за представяне.
- [ ] Live demo; формална презентация не се изисква.
- [ ] Представяне на high-level design, после low-level design, после deep dive.
- [ ] Подготвени възможни бъдещи подобрения.
- [ ] Готова среда, така че да не се чака изпълнението на pipeline по време на защитата.
- [ ] Демонстрация в рамките на 12–15 минути с оставени няколко минути за въпроси.

В PDF е посочен срок за предаване 14 януари 2026 г., 23:59, без приемане след срока. Приложимостта на тази дата за текущото издание на курса трябва да бъде уточнена.
