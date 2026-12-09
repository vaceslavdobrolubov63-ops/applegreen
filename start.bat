@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion

cd /d "%~dp0"
echo === Запуск проекта apple-green ===

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ОШИБКА] Node.js не найден в PATH. Установите Node.js LTS и перезапустите скрипт.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [INFO] Папка node_modules не найдена. Выполняю npm install...
    call npm install
    if %errorlevel% neq 0 (
        echo [ОШИБКА] Не удалось установить зависимости.
        pause
        exit /b 1
    )
)

set "ENTRY="
for %%F in (server.js server\index.js api\server.js app.js index.js main.js) do (
    if not defined ENTRY if exist "%%F" set "ENTRY=%%F"
)

if defined ENTRY (
    echo [OK] Найден серверный файл: %ENTRY%
    start "" http://localhost:3000
    node "%ENTRY%"
    goto :end
)

if exist "package.json" (
    findstr /i "\"dev\"" package.json >nul 2>nul
    if !errorlevel! equ 0 (
        echo [OK] Запускаю dev-сервер через npm run dev...
        start "" http://localhost:5173
        call npm run dev
        goto :end
    )
)

if exist "node_modules\.bin\vite.cmd" (
    echo [OK] Запускаю Vite dev-сервер...
    start "" http://localhost:5173
    call "node_modules\.bin\vite.cmd" --host
    goto :end
)

if exist "dist\index.html" (
    echo [OK] Поднимаю локальный сервер для папки dist на порту 4173...
    start "" http://localhost:4173
    npx --yes serve dist -l 4173
    goto :end
)

echo [ОШИБКА] Не найдена точка запуска (ни серверный .js, ни vite, ни dist\index.html).
pause

:end
endlocal