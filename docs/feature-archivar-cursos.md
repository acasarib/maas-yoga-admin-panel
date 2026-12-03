# Feature: Archivar cursos

> **Estado:** especificado, no implementado.
> **Fecha:** 2026-12-03
> **Pedido por:** Luli (WhatsApp, 18/11/2026), con requisitos confirmados en dos rondas de preguntas.

---

## Resumen ejecutivo

El listado de cursos acumula las camadas de todos los años. Como cada año se crea un curso
nuevo con el mismo nombre, la lista crece indefinidamente y cuesta encontrar lo que está en
uso hoy.

El pedido, en palabras de la usuaria:

> "no queremos verlos en la lista, pero los necesitamos guardado como historial y poder
> acceder a ellos en caso de necesitar"

El alcance es **exactamente eso**: ocultar del listado, mantener accesible. Nada más.

---

## Requisitos confirmados

Preguntados y respondidos explícitamente — **no asumir nada más allá de esto**:

| # | Pregunta | Respuesta |
|---|---|---|
| 1 | ¿Archivar afecta balance o reportes? | **No.** "solo esperamos que no aparezcan en el listado de cursos, en balances y reportes continuan normal" |
| 2 | ¿Molestan en otras pantallas? | **No.** "solo en el listado de cursos" |
| 3 | ¿Las camadas de agosto cruzan de año? | **Sí.** "se cursan de agosto a agosto" |
| 4 | ¿Se necesita el historial? | **Sí**, accesible para consulta (exámenes, pagos viejos) |

### Contexto del dominio (relevante para el diseño)

- Cada año se crean cursos nuevos **divididos por camada**: año × cuatrimestre
  (marzo / agosto) × modalidad (online / presencial).
- Entre camadas cambia todo: días, horarios, profesor, precio, alumnos.
- La separación por camada es **un requisito del negocio**, no un defecto del modelo: el
  registro académico de cada alumno (para exámenes) está atado a su camada.

> **Decisión de diseño derivada:** una fila de `course` por camada es la representación
> correcta. **No** se reestructura el modelo (no se introduce `course` + `courseCycle`):
> sería renombrar la misma cosa sin ganancia, con un costo altísimo (314 referencias a
> `courseId` en 45 archivos, sin migraciones ni tests, sobre datos fiscales).

---

## Diseño

### Modelo

Una columna nueva en `course`:

```js
archivedAt: { type: Sequelize.DataTypes.DATE, allowNull: true, defaultValue: null }
```

Nullable, y el nulo hace de flag (`null` = activo). Se elige `archivedAt` sobre un booleano
porque al mismo costo queda registrado **cuándo** se archivó.

`sequelize.sync({ alter: true })` agrega la columna sola al reiniciar — no hace falta
migración manual.

### UI: dos tabs, no tres

```
┌─────────────┬──────────────┐
│  Activos    │  Archivados  │        ← "Activos" es el default
└─────────────┴──────────────┘
```

**Se descarta el tab "Todos"** que se había pensado inicialmente: la usuaria nunca mencionó
necesitar verlos mezclados, y un tercer tab reintroduce justamente la duda que la feature
quiere eliminar ("¿en qué tab estaba lo que busco?").

### Búsqueda: acotada al tab, con pista cruzada

La búsqueda opera **solo sobre el tab activo**. El flujo real de la usuaria es "99% del
tiempo trabajo con lo actual, y de vez en cuando voy a buscar uno viejo a propósito" — una
búsqueda que abarcara ambos le metería ruido todos los días por un caso excepcional.

Para que no quede un callejón sin salida: si busca en **Activos** y no hay resultados pero sí
hay coincidencias archivadas, mostrar una pista:

```
No hay cursos activos que coincidan.
→ Hay 3 cursos archivados que coinciden. [Ver archivados]
```

Implementación: al dar 0 resultados en Activos, disparar una consulta extra con
`archived=true` y el mismo título, solo para obtener el conteo.

### Archivado en lote: por "finalizados", NO por año

El criterio **no es el año de inicio**. Como las camadas de agosto van de agosto a agosto,
agrupar por año calendario archivaría una camada que todavía está en curso.

El criterio correcto es **si el curso ya terminó**:

```sql
archived_at IS NULL
AND end_at IS NOT NULL     -- excluye cursos circulares
AND end_at < CURRENT_DATE
```

⚠️ **`end_at IS NOT NULL` es obligatorio.** Los cursos con `isCircular: true` no tienen
fecha de fin real — el frontend manda `endAt: null` (`createUpdateCourse.jsx:70`). Sin esa
condición se archivarían cursos circulares que están activos.

**UX del lote:** el botón no archiva a ciegas. Trae los candidatos, los muestra agrupados por
camada (derivada de `startAt`: "Camada marzo 2024", "Camada agosto 2024") para que sea
legible en los términos en que ella piensa, y ella confirma destildando lo que quiera dejar
afuera. El backend recibe **la lista explícita de ids confirmados**, no un criterio.

---

## Restricciones encontradas en el código

Dos hallazgos que condicionan la implementación:

### 1. `GET /courses` está expuesto por API key → el filtro debe ser opt-in

`backend/app/routes/coursesRoute.js:57`

```js
router.get("/", verifyTokenOrApiKey, withApiKeyPermission(API_KEY_PERMISSIONS.COURSE_READ), controller.getAll);
```

Hay integraciones externas consumiendo este endpoint. Si el filtro de archivados cambiara el
comportamiento por defecto, se les rompería la respuesta sin aviso.

→ **`getAll` sin el parámetro `archived` debe devolver todo, como hoy.** El filtro es
tri-estado y explícito:

| `archived` | Devuelve |
|---|---|
| `false` | solo activos (tab Activos) |
| `true` | solo archivados (tab Archivados) |
| ausente | **todo — comportamiento actual, sin cambios** |

### 2. No tocar los selectores de curso

`SelectCourses` (`frontend/src/components/select/selectCourses.jsx`) también consume
`getCourses`, y lo usan el alta de pagos, balance y detalle de alumno.

**No se les aplica el filtro.** Razón concreta: si entra un **pago atrasado de un curso de
2025** y el curso está archivado, con el filtro aplicado no habría forma de cargarlo. La
respuesta 2 además confirma que ahí no molestan.

Como `getAll` sin parámetro mantiene el comportamiento actual, esto sale gratis: basta con
**no** pasar `archived` desde `SelectCourses`.

---

## Plan de implementación

### Backend

| Archivo | Cambio |
|---|---|
| `app/db/models/course.js` | agregar `archivedAt` (DATE, nullable, default null) |
| `app/services/courseService.js` | `getAll`: aceptar `archived` tri-estado y agregar el `where` correspondiente. **Agregar también `order: [["startAt", "DESC"]]`** — hoy no tiene `ORDER BY`, así que el orden es indefinido (en la práctica, por inserción = los más viejos primero) |
| `app/services/courseService.js` | `getArchivableCourses()`: candidatos según el criterio de arriba |
| `app/services/courseService.js` | `archiveCourses(ids)` / `unarchiveCourses(ids)`: setean/limpian `archivedAt` |
| `app/controllers/coursesController.js` | leer `archived` de `req.query`; handlers para los endpoints nuevos |
| `app/routes/coursesRoute.js` | rutas nuevas (ver orden abajo) |

**Endpoints:**

```
GET  /courses?archived=true|false        ← filtro opt-in sobre el existente
GET  /courses/archivable                 ← candidatos para el lote
PUT  /courses/archive                    ← body: { courseIds: [...] }
PUT  /courses/unarchive                  ← body: { courseIds: [...] }
```

⚠️ **Orden de rutas:** `/courses/archivable`, `/courses/archive` y `/courses/unarchive`
tienen que declararse **antes** de `/courses/:id` (línea 93), si no Express matchea `:id` y
nunca llegan. El repo ya pisó este palito (commit `623dbbd` "fix: endpoints order") y por eso
las rutas `/tasks` están declaradas antes de `/:id`.

Los endpoints de escritura llevan `verifyToken` + `blockAuditors`, siguiendo el patrón
existente (los auditores no pueden editar ni borrar cursos, así que tampoco archivar).

> **No reutilizar `editById` para archivar.** Esa función borra y recrea todos los períodos de
> profesor del curso cuando el payload trae `professors`
> (ver `docs/deuda-tecnica-periodos-profesor-curso.md`). Endpoints dedicados evitan cualquier
> chance de que el frontend mande el body completo del curso y dispare ese efecto.

### Frontend

| Archivo | Cambio |
|---|---|
| `src/services/coursesService.js` | `getCourses(page, size, title, archived)`; `getArchivableCourses()`; `archiveCourses(ids)`; `unarchiveCourses(ids)` |
| `src/pages/courses.jsx` | tabs Activos/Archivados; pasar `archived` en `fetchCourses`; pista cruzada al dar 0 resultados; acción de archivar/desarchivar por fila; botón de archivado en lote |
| nuevo: `src/components/modal/archivarCursosModal.jsx` | lista de candidatos agrupada por camada, con checkboxes y confirmación |

---

## Qué NO cambia

- **Balance, reportes y liquidaciones de profesores:** sin tocar. Un curso archivado sigue
  contando exactamente igual (requisito 1).
- **Los selectores de curso** (alta de pagos, balance, detalle de alumno): siguen viendo todos
  los cursos, archivados incluidos.
- **`GET /courses` sin parámetros:** misma respuesta que hoy (compatibilidad con API keys).
- **El modelo de datos:** solo se agrega una columna. No se reestructura nada.
- **`getById`:** sin filtro, los cursos archivados siguen accesibles por id.

---

## Plan de verificación

1. Archivar un curso → desaparece de "Activos", aparece en "Archivados".
2. Desarchivarlo → vuelve a "Activos".
3. **El curso archivado sigue apareciendo en el desplegable de curso al cargar un pago.**
4. **Cargar un pago sobre un curso archivado** y verificar que impacta en balance igual que antes.
5. Entrar al detalle de un curso archivado por URL directa → funciona (historial accesible).
6. `GET /courses` sin parámetros (simulando una API key) → devuelve activos **y** archivados.
7. Buscar en "Activos" algo que solo existe archivado → aparece la pista con el conteo correcto.
8. **Lote:** verificar que los candidatos excluyen (a) los circulares, (b) los que no terminaron,
   (c) los ya archivados.
9. **Caso agosto:** con una camada agosto-2025 que termina en agosto-2026, confirmar que
   **no** aparece entre los candidatos mientras hoy < agosto-2026.
10. Un auditor no puede archivar ni desarchivar.

El paso 9 es el que valida la decisión de usar `endAt` en vez del año de inicio.

---

## Descartado (y por qué)

| Idea | Por qué no |
|---|---|
| Reestructurar a `course` + `courseCycle` | El modelo actual ya es correcto: una fila por camada es lo que el negocio necesita. Costo enorme (314 refs, sin tests ni migraciones, datos fiscales) para cero ganancia funcional. |
| Tab "Todos" | Nadie lo pidió; reintroduce la duda de "en qué tab busco". |
| Mostrar el año en los desplegables de curso | Se había propuesto para desambiguar, pero la usuaria eligió el alumno primero y ahí solo ve los cursos de ese alumno: *"es fácil y directo"*. Resolvía un problema inexistente. |
| Botón "duplicar curso para el próximo ciclo" | Entre camadas cambian días, horarios, profe y precio — queda muy poco para copiar. |
| Derivar "archivado" solo de las fechas, sin flag | Los cursos circulares no tienen fecha de fin, y no permitiría excepciones ("terminó pero lo seguimos usando"). |
| Archivado en lote por año calendario | Las camadas de agosto van de agosto a agosto: archivaría camadas todavía en curso. |
