# Участие в разработке Polden

Для исправления ошибки выберите воспроизводимый сценарий и зафиксируйте входную модель, последовательность действий и ожидаемый результат. Используйте нативные операции, схемы и проверяемые геометрические ссылки FreeShape. Для новых окон и сообщений готовьте русский и английский тексты.

Проверяйте численные параметры геометрии, перестройку и открытие сохранённого файла, отмену и повтор действий, восстановление после ошибки. Добавляйте проверку браузером, когда изменение затрагивает ввод, выбор объектов или состояние интерфейса. Перед выпуском устраняйте ошибки геометрии и потери данных. Некритичные отличия заносите в список задач. Исторические результаты сравнений с Qt доступны в [матрице возможностей FreeShape Web](webcad/DESKTOP_PARITY.md).

```sh
cd cad
python -m venv .venv
.venv/bin/python -m pip install -r requirements.txt pytest
QT_QPA_PLATFORM=offscreen .venv/bin/python -m pytest -q webcad/test*.py tests

(cd .. && docker build -f webcad/Dockerfile -t polden:test .)
docker run -d --name polden-test -p 127.0.0.1:8086:8080 polden:test
(cd webcad && npm install --no-save playwright@1.64.1 && npx playwright install chromium firefox)
node webcad/smoke.mjs
xvfb-run -a -s '-screen 0 1280x1024x24' env CAD_BROWSER=firefox node webcad/smoke.mjs
CAD_URL=http://127.0.0.1:8086 node webcad/audit/browser.mjs captures/sketch
CAD_URL=http://127.0.0.1:8086 CAD_EXAMPLES="$PWD/examples" node webcad/audit/browser.mjs captures/history --history-only
```

Заимствования из FreeShape оформляйте отдельно с исходным SHA и проверками на используемом в браузере OCP.wasm. Для релиза проверьте CI на SHA тега, скачайте опубликованный образ и проверьте его фактический запуск. Геометрические тесты должны проходить в нативном ядре и в браузере.
