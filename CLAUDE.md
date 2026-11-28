# Gula Logística — CLAUDE.md
> App en producción. Leer primero `CONTEXTO.md` (negocio) y, de `PENDIENTES.md`, las secciones 🔴 y 🟡. `MEJORAS.md` (decisiones y lecciones, 49 KB) se lee por apartados: `rg -n '^## ' MEJORAS.md` y abre siempre el de lo que toques (dinero, planning, seguridad…); no lo leas entero.

## CORE
- Idioma: SOLO español (código, comentarios, UI, commits). Hay comentarios viejos en inglés (auth): no reescribirlos solo por eso.
- Salida: código directo, sin relleno.
- Privacidad: el repo es PÚBLICO. Nunca nombres reales, teléfonos, tarifas, saldos en €, contraseñas ni tokens en código, tests, docs ni commits (en tests: Ana, Luis, Eva…). Lo vigila `scripts/privacidad.mjs` (los nombres del equipo los lee de la base, sin lista que mantener) en cada commit (`.githooks`; si una copia no lo tiene: `git config core.hooksPath .githooks`) y en GitHub Actions: si para, cambiar el dato, nunca `--no-verify`. Normas para cualquier IA: `AGENTS.md`. Ya pasó con `balancesData.js` y con claves de admin; el historial se limpió el 04/10 (ver `MEJORAS.md`). Comprobarlo con `git grep -nIw -iE 'nombre1|nombre2'` (con `-w`: `\b` no funciona en `git grep` y da «limpio» en falso).
- Datos sensibles (nombres, tarifas y transporte, empresas de alquiler, contactos, saldos): SOLO en Mongo. El código no lleva valores por defecto de ellos (sin dato, la app lo pide o avisa, nunca inventa uno); los tests, datos inventados.
- Docs: actualizar `CONTEXTO.md`/`PENDIENTES.md` en el mismo commit si el cambio afecta al negocio o deja algo a medias. Cortos: lo resuelto sale de `PENDIENTES.md` (queda en git), sin narrativas largas.

## DATA SCHEMA
- `meta.dateRange` (`Del 15 al 20 de Septiembre de 2026`): de él salen las fechas reales (`taskPlanning.js`); ilegible = nada se resuelve por fecha. Semana: martes→domingo + lunes de COLA. `sundayMonday.tasks` es una sola lista domingo+lunes: `targetDay` ('Domingo'/'Lunes'); sin él, para saber si ya pasó cuenta como lunes (`resolveTaskEvalDay`) y para fichar vale domingo o lunes, la primera ocurrencia que no haya terminado (`getNextTaskStart`).
- Tarea: `{ id, text, timeFrame "HH:MM - HH:MM", assigned[], completed, completedAt, reopened, active, event, targetDay }`. `active: false` = desactivada (no se borra). Se marca SOLO a mano (clic en el Cuadrante, o «Marcar como completada» de la tarea en curso, que ficha su tramo con `taskRef`) o al fichar su salida — nada se marca solo por la hora.
- Texto de tarea `"EVENTO - Tarea"` (guion normal entre espacios, `data/eventNaming.js`; `+` para varios eventos) — de ahí sale el coste por evento. No reescribir textos de tareas ya fichadas (el fichaje guarda el texto): usar el campo `event`.
- Task ID: corta y manual por día (`m1`, `mi2`, `v1c`…), sin chocar con las del mismo día. `taskRef` de un fichaje lleva día, índice, `weekId`, `taskId` y `taskText` (`refDeTareaFichada`); la salida busca la tarea por id o texto (`indiceDeTareaFichada`), no a ciegas por índice.
- Week ID: `week_<Date.now()>_<sufijo>` a mano; borradores automáticos `week_auto_AAAA-MM-DD` (martes que la abre). `meta.status` `"Borrador"` hasta que un admin la acepta (`"Operativa Activa"`). `week_3` es la semilla base (no renombrar sin tocar `server/src/data/logisticsData.js` y el bootstrap).
- Equipo: solo en Mongo (`/api/roster`, `hooks/useWorkers.js`); el código no trae ninguna lista de arranque. `assigned` usa sus nombres exactos: renombrar a alguien sin migrar los `assigned` los deja huérfanos.
- WorkerBalance ID: `nombre.toLowerCase().replace(/\s+/g, '-')` — cambiar el nombre sin el id rompe su vínculo con fichajes/saldos.
- ClockEntry ID: `crypto.randomUUID()` (`data/fichajes.js`, `crearFichaje`). `POST /api/clock` es idempotente por id (cola offline).

## CODE & UX
- Diffs mínimos, sin duplicar: buscar primero el helper que ya existe. Responsive 320–1920 px de verdad (sin scroll horizontal). Simetría: tarjetas hermanas, misma altura (rejilla que estira; nunca `items-start` ni `columns-*` entre tarjetas) y filas que se llenan (`auto-fit`), no huecos ni una suelta.
- Archivos de ~800 líneas como máximo: al tocar uno más grande, sacar a su propio archivo la pieza que se toca (ver «Archivos grandes» en `PENDIENTES.md`), sin reescribirlo entero.
- UI: solo Tailwind + animaciones propias (`animate-fadeIn|aparecer|pop|pulse…`, keyframes en `client/src/index.css`; iconos animados por regla global o clase `icono-campana|camion|reloj|latido|destello`). Respetar "reducir movimiento". Sin librerías de animación. Títulos con `font-outfit` (lleva respaldo; nunca `font-['Outfit']`).
- Componentes base (`components/ui/`) antes de copiar clases: `Modal`+`CabeceraModal`, `Input`/`Selector`/`AreaTexto`/`Campo`, `Tarjeta`, `EstadoVacio`, `BarraProgreso`, `KpiCard`, `Seccion`, `SelectorPosicion`. Acciones del panel: `components/panel/acciones.js`. Importes/horas: `data/formatoFinanciero.js`; tarifa de alguien: `tarifaDe` (y `tarifaCorta` para etiquetas) de `data/tarifas.js`, con las por defecto de Mongo (`data/tarifasPorDefecto.js`, nunca un número en el código); camiones para elegir: `data/flota.js`; fechas: `utils/dateUtils.js`; horarios "HH:MM - HH:MM": `data/horarios.js`; comparar textos: `plano` de `utils/texto.js`; nombres de personas: `data/nombresTrabajadores.js` (`mismoNombre`, `fichaDePersona`; nunca «lo contiene»); fechas e ids de semana: `data/fechasSemana.js`; fichajes: `data/fichajes.js`; enlaces y abrir otra pestaña: `data/enlaces.js` (`abrirEnPestanaNueva`, nunca `window.open` suelto); quién hace cada tarea (reparto, disponibilidad, límites): `data/optimizadorPlanning.js` + `data/disponibilidad.js`; Gemini: `data/editorIa.js` (elige el camino que menos gasta) sobre `data/planificadorIa.js`; informe de un evento en Excel: `data/informeEventos.js` + `data/excelEventos.js` (exceljs, se carga al pulsar); descargar un archivo hecho en el navegador: `descargarArchivo` de `data/enlaces.js`; dinero de un turno abierto: `data/costeEnVivo.js`, y lo que cambia cada segundo va en `<EnVivo>` (nunca repintar la pantalla entera). Avisos y confirmaciones: `useDialog()` (`contexts/DialogContext.jsx`), nunca `window.alert/confirm`. Iconos: lucide.
- Tests (Vitest): `npx vitest run` en `client/` y en `server/` (`vitest.setup.js` fija supertest a 127.0.0.1), `npx eslint <archivos>` en `client/`. Corren en UTC: lo que toque fechas, pasarlo también con `TZ=Europe/Madrid npx vitest run`. Componentes con `client/src/test/render.jsx` (monta los proveedores). Un bug arreglado lleva su test "BUG evitado: …".
- Verificación = tests + `npm run build` + mirar la app en el navegador (escritorio y móvil) + `curl` a Render si toca servidor. Build verde ≠ funciona.
- ⚠️ `npm run dev` usa la API de PRODUCCIÓN (`client/.env`): en local solo mirar; nada de fichar, marcar ni guardar.
- Seguridad: secretos solo en Render/Atlas; todo acceso de admin por `/api/auth/*` y `requireAdmin`. Antes de mergear algo de auth o dinero, releer esta sección y `MEJORAS.md`.
- IA (Gemini): se enseña la propuesta (`diffSemana.js`) y se revisa antes de aplicarla a una semana. `assigned` ya solo admite nombres del equipo (esquema), pero camiones, horarios y lugares son texto libre: `avisosDeSemana` avisa de camiones fuera de la flota y de solapes.
- MCP de Gemini (`mcp__google-gemini__*`, solo si la sesión lo tiene): encargarle lo que hace mejor o más barato — probar los prompts del asistente (`data/editorIa.js`) con el Gemini real, una segunda opinión independiente antes de mergear dinero o auth, resumir textos enormes y buscar en Google. Antes, comprobar que responde (una pregunta corta); si falla, seguir sin él y decírselo al usuario. Nunca mandarle datos reales (nombres, teléfonos, saldos, claves): inventados, como en los tests. Lo que diga es una opinión: comprobarla antes de aplicarla.

## ORQUESTACIÓN (subagentes)
- La sesión principal orquesta: parte cada petición en tareas, decide quién hace cada una, junta los resultados, verifica (tests, build, navegador) y es la ÚNICA que hace commit, merge y push.
- A un subagente (herramienta Agent), varios en paralelo si no dependen entre sí:
  · búsquedas y análisis amplios («dónde se usa X», repasar un área entera): `Explore`;
  · revisión independiente de un cambio antes de mergear (bugs y código repetido): `pr-review-toolkit:code-reviewer`; con dinero o auth, además la segunda opinión de Gemini;
  · cambios grandes que no se tocan entre sí: uno por subagente, cada uno en su worktree (`isolation: "worktree"`);
  · comprobaciones largas que no bloquean lo demás (la batería de una zona, una auditoría).
- No a un subagente lo pequeño ni lo que depende del paso anterior (un arreglo, un texto, seguir con lo mismo): empieza en frío, cuesta más y pierde lo que ya se sabe.
- Cada encargo, completo y por escrito: objetivo, archivos, qué NO tocar y cómo comprobarlo, más las normas de aquí (privacidad, solo español, en local nada que escriba en producción, sin commits). Lo que devuelve es un informe: se comprueba antes de darlo por bueno.
- Al usuario se le dice qué se encargó a quién y qué salió.

## WORKFLOW
- El planning vive en Mongo: `logisticsData.js` (cliente/servidor) es solo semilla. Editar las tareas de una semana = `POST /api/logistics/weeks` con el objeto COMPLETO (reemplaza el documento; control por `updatedAt`, 409 si alguien guardó antes).
- Dos checkouts: el worktree (rama de trabajo) y la copia principal (`main`, solo para merge + push; su ruta: `dirname "$(git rev-parse --path-format=absolute --git-common-dir)"`). Antes de fusionar, traer `origin/main` a la rama (otras sesiones trabajan en paralelo).
- Deploy cliente: automático en cada push a `main` (GitHub Action, ~1 min; comprobar `gh run list` y el hash del bundle en la URL pública). Servidor: Render auto-despliega (de 5 a 30 min y no avisa): `curl …onrender.com/api/health` dice el commit desplegado (`version`).

```bash
git add -A && git commit -m "..."                                        # en el worktree
PRINCIPAL="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"   # la copia principal
git -C "$PRINCIPAL" merge <rama-worktree>
git -C "$PRINCIPAL" push origin main
gh run list --limit 1
```

## PROHIBITED
- Contraseñas, tokens o datos financieros/personales reales en código, commits, tests o docs.
- Renombrar `name` de un trabajador, `id` de semana o `weekId` sin migrar las referencias.
- Dar por buena una vista solo porque compila.
- Poner secretos o contraseñas en el chat (flujo del token o que el usuario lo pegue en Render/Atlas). Borrar datos reales sin permiso explícito.
- Tocar la base `BeraCode_Gula` o colecciones `event_*`/`beverages`/`clientes`/`corners`/`departments` (CaterFlow, otro proyecto, mismo cluster).
