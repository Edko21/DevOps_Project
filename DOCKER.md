# Inventory с Docker

От коренната папка на проекта:

```powershell
docker compose up --build -d
docker compose ps
curl.exe --fail http://127.0.0.1:8080/api/health
```

Отвори http://127.0.0.1:8080. Ако порт 8080 е зает от `npm start`, първо спри локалния сървър с Ctrl+C.

Image се компилира на етапи: React frontend, C++ API с domain тестове, runtime без компилатори. Runtime работи като потребител 10001, а Compose публикува порта само на loopback адреса на компютъра.

SQLite е в named volume `inventory-data`, монтиран на `/app/data`. Реалната локална папка `data` не се копира в image. За проверка на постоянния запис добави тестови данни, изпълни `docker compose down`, после `docker compose up -d` и провери данните. Не използвай `down -v`, освен ако искаш да изтриеш тестовата база.

```powershell
docker compose logs --tail 50
docker compose down
```

API по подразбиране слуша на `127.0.0.1`, а Docker CMD задава `--bind 0.0.0.0`. Host проверката остава включена; допълнителен точен Host може да бъде разрешен с повторяемия аргумент `--allowed-host hostname:port`. Origin проверката за запис също остава включена. При промяна на външния порт добави съответния Host в аргументите.

Приложението няма потребителска автентикация. Тази конфигурация е за локална демонстрация. Преди публичен deployment са нужни контрол на достъпа и TLS. Само един процес трябва да използва SQLite volume наведнъж.
