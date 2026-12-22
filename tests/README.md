# C++ API integration tests

Build the `inventory-api` CMake target, then run from the repository root with Node.js 22.19 or later:

```powershell
node --test tests/api.integration.test.mjs
```

The test discovers `inventory_system/build/Release/inventory-api.exe` and common single-configuration build locations. To test another build, set its absolute path explicitly:

```powershell
$env:INVENTORY_API_BIN = 'D:\invenstory_system\inventory_system\build\Release\inventory-api.exe'
node --test tests/api.integration.test.mjs
```

The suite starts the real C++ HTTP server on a free loopback port with a unique temporary SQLite database and static files. It verifies HTTP validation, revision conflicts, foreign-origin protection, material and type management, stock delivery and correction, reservation and completion rules, inventory recounts, archiving, static frontend delivery, and persistence across a server restart. A separate SQLite connection deliberately holds a write lock to verify that a failed save leaves the published state unchanged and that the server recovers after the lock is released. Node 22 may print an experimental warning for its built-in SQLite module.

It never opens the application's actual database. Cleanup terminates only the executable it spawned and removes only its own generated temporary directory.
