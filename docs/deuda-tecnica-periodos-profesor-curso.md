# Deuda técnica: períodos de profesor en cursos (`professor_course`)

> **Estado:** analizado, no implementado. Documento de referencia para retomar más adelante.
> **Fecha del análisis:** 2026-11-19
> **Contexto:** nadie reportó este problema; el sistema se usa así hace años. Se documenta
> para no perder el hallazgo, no porque haya urgencia.

---

## Resumen ejecutivo

Al editar un curso, el backend **borra físicamente todos los períodos de profesor de ese
curso y los recrea desde el payload**. No es un "desvincular": es un `DELETE` real, sin
borrado lógico ni rastro de auditoría.

Consecuencias, de mayor a menor gravedad:

1. **La plata ya liquidada no se pierde** (los `payment` sobreviven), pero
2. **se pierde la justificación del pago** (`criteria`, `criteriaValue`, `courseValue`),
3. **el recálculo de períodos pasados cambia en silencio** — el profesor desaparece del
   resultado sin error ni advertencia, y
4. **se reasignan los ids de todos los períodos** del curso, incluso de los profesores que
   no se tocaron.

El punto 4 es el único que se propone arreglar ahora (ver
[Cambio mínimo propuesto](#cambio-mínimo-propuesto)), porque es el único que se puede
corregir sin alterar el comportamiento observable del sistema.

---

## Estado actual

### El código

`backend/app/services/courseService.js:140-148`

```js
export const editById = async (courseParam, id) => {
  await course.update(courseParam, { where: { id } });
  if ("professors" in courseParam) {
    checkOverlappingProfessorsPeriods(courseParam.professors);
    professorCourse.destroy({ where: { courseId: id } });   // ← borra TODOS los períodos
    await createProfessorCourse(id, courseParam.professors); // ← los recrea desde el payload
  }
  return getById(id);
};
```

Cada guardado de un curso con profesores dispara un **destroy + recreate completo**. El
profesor que se quitó simplemente no viene en el payload, así que su período no se recrea.

### Por qué no hay red de contención

| Mecanismo | Estado |
|---|---|
| Borrado lógico (`paranoid`) | ❌ No existe en ningún modelo del proyecto |
| `timestamps` en `professor_course` | ❌ Desactivado (`professorCourse.js:17`) |
| Log de auditoría | ❌ Existe `logPayment` para pagos, nada para períodos |
| FK de `payment` al período | ❌ `payment.belongsTo(professor)` apunta al **profesor**, no al período |

### Por qué los pagos sobreviven pero quedan huérfanos de contexto

No hay FK entre `payment` y `professor_course`. Un pago liquidado a un profesor se guarda
como una fila de `payment` con `professorId`, `courseId`, `periodFrom` y `periodTo`. Eso
sobrevive al borrado del período.

Lo que **no** sobrevive es el criterio con el que se calculó ese monto: `criteria`,
`criteriaValue` y `courseValue` viven únicamente en la fila de `professor_course`. Al
borrarla queda un pago de $X sin forma de explicar ni re-derivar de dónde salió.

### Por qué el recálculo cambia en silencio

En `calcProfessorsPayments` la asociación pago ↔ profesor **no es por FK: se resuelve por
rango de fechas en el momento del cálculo** (`paymentBelongToProfessor`,
`courseService.js:9-21`).

```
getProfessorPeriodsInCourse(courseId)  →  no devuelve período para ese profesor
paymentBelongToProfessor(...)          →  falsy
                                       →  el profesor NO aparece en el resultado
```

No hay excepción ni warning. Un período pasado deja de ser recalculable, y una liquidación
vieja comparada contra un recálculo nuevo no va a coincidir.

### Escenario concreto

```
Marzo 2026:  Ana da Hatha, criterio 50% de lo recaudado.
             Se le liquidan $80.000 por marzo.   ✅ el payment queda

Junio 2026:  Ana deja el curso. Alguien la quita desde "editar curso".
             → su fila de professor_course se borra físicamente.

Julio 2026:  El contador pide revisar la liquidación de marzo.
             Se recalcula marzo → Ana no aparece.
             El pago de $80.000 sigue ahí, pero no queda nada que
             explique el 50% ni contra qué base se calculó.
```

---

## Bug latente encontrado en el camino

`professorCourse.destroy(...)` en `courseService.js:144` **no tiene `await`**. Inmediatamente
después se ejecuta `await createProfessorCourse(...)`.

Con un pool de conexiones, el `DELETE` y el `INSERT` pueden salir por conexiones distintas y
correr en orden invertido. Si el `DELETE` llega después del `INSERT`, **borra los períodos
recién creados**. Hoy funciona por timing, no por diseño.

El mismo patrón sin `await` está en `deleteById` (`courseService.js:136-138`):

```js
export const deleteById = async (id) => {
  course.destroy({ where: { id } });   // ← sin await
};
```

El cambio mínimo propuesto abajo elimina este riesgo de paso, porque envuelve todo en una
transacción con `await`.

---

## Arreglo de fondo (NO es lo que se va a hacer ahora)

Para dejarlo anotado, si algún día se retoma el problema real:

- **No borrar nunca un período que ya tiene pagos liquidados.** En vez de eliminarlo,
  cerrarlo (ajustar `endAt` a la fecha de salida) o marcarlo como inactivo. Preserva criterio
  y valores, y mantiene consistente el recálculo histórico.
- Activar `paranoid: true` o un flag `active` en `professorCourse`, y habilitar `timestamps`
  para tener al menos cuándo se creó/modificó cada período.

**Requisito previo:** esto toca la liquidación de profesores, que **no tiene tests**
(el proyecto no tiene suite de backend). Antes de cambiar la semántica de borrado habría que
cubrir `calcProfessorsPayments` con casos de período cerrado.

---

## Cambio mínimo propuesto

**Objetivo:** que al editar un curso **no se reasignen los ids de los períodos existentes**.
Nada más. Sin cambiar qué períodos quedan, ni cómo se calculan las liquidaciones, ni la
respuesta del endpoint.

### Hallazgo clave: el frontend ya manda los ids

Esto es lo que hace el cambio viable y chico. El payload que llega al backend **ya distingue
períodos existentes de nuevos**, sin tocar una línea de frontend:

| Caso | Qué manda el frontend | Dónde |
|---|---|---|
| Período existente sin tocar | viene de `courseToEdit.periods`, **con `id`** | `createUpdateCourse.jsx:40-43, 71` |
| Período existente editado | `professor.id = props.periodToEdit.id` → **con `id`** | `professorInfo.jsx:53-55` |
| Período nuevo | objeto armado desde cero, **sin `id`** | `professorInfo.jsx:43-49` |

Y el backend ya devuelve el `id` de cada período en `getProfessorPeriodsInCourse`
(`courseService.js:33`), que es lo que alimenta `courseToEdit.periods`.

> **Conclusión: el cambio es 100% backend, contenido en `editById`. Cero cambios de frontend.**

### Algoritmo

Reemplazar el `destroy` + `bulkCreate` por un diff:

```
1. Leer los períodos actuales del curso:
      existentes = SELECT id FROM professor_course WHERE course_id = :id

2. Particionar el payload:
      aActualizar = payload.filter(p => p.id != null)
      aCrear      = payload.filter(p => p.id == null)

3. VALIDAR pertenencia (seguridad):
      todo id de aActualizar debe estar en existentes.
      Si no → 400. Sin esto, un id de otro curso podría robarse un período ajeno.

4. Calcular bajas:
      aBorrar = existentes - ids(aActualizar)

5. Ejecutar dentro de UNA transacción, con await en todo:
      UPDATE  cada aActualizar  (where: { id, courseId })  ← scope doble, por seguridad
      INSERT  aCrear
      DELETE  aBorrar

6. return getById(id)   ← sin cambios
```

`checkOverlappingProfessorsPeriods(courseParam.professors)` se mantiene tal cual y **sigue
siendo correcto**: es una función pura que valida solapamientos dentro del payload, y el
payload representa el estado final completo deseado.

### Trampas a tener en cuenta

**1. `courseValue` opcional — la más sutil, y la que puede introducir un bug.**

El frontend solo incluye `courseValue` si no está vacío (`professorInfo.jsx:50-52`). Con el
`destroy`+`create` actual, un `courseValue` ausente termina en `NULL` de forma natural.

Con `UPDATE`, Sequelize **solo actualiza los campos presentes en el objeto**. Entonces un
período que antes tenía `courseValue: 5000` y ahora debería quedar sin valor **se queda con
el 5000 viejo**.

→ Hay que normalizar explícitamente antes del update: `courseValue: p.courseValue ?? null`.
Vale revisar el mismo criterio para cualquier otro campo opcional.

**2. `professorId` puede cambiar en un período existente.**

El modal permite editar un período y cambiarle el profesor manteniendo el mismo `id`. El
`UPDATE` tiene que incluir `professorId`, no asumir que es inmutable.

**3. Scope doble en el `UPDATE`.**

Usar `where: { id, courseId }` y no solo `where: { id }`. Defensa en profundidad: aunque el
paso 3 ya valida pertenencia, el scope evita que un bug futuro permita mover un período de
un curso a otro.

**4. `timestamps: false`** → no hay `updatedAt` que mantener. Un problema menos.

### Qué NO cambia

- El conjunto final de períodos del curso es **idéntico** al que produce el código actual.
- La liquidación de profesores, el recálculo y `calcProfessorsPayments`: sin tocar.
- La forma de la respuesta (`getById`): sin tocar.
- El comportamiento destructivo al quitar un profesor: **se mantiene**. Este cambio no
  arregla la pérdida de criterio (eso es el arreglo de fondo). Solo deja de borrar y recrear
  los períodos que nadie pidió tocar.

### Plan de verificación (manual, no hay suite de tests)

Sobre un curso de prueba con 2 profesores (A y B):

1. Guardar sin cambios → los ids de A y B **se mantienen**. (Hoy cambian: es el bug.)
2. Editar solo el criterio de A → el id de A se mantiene, el de B también.
3. Agregar un profesor C → A y B conservan su id, C obtiene uno nuevo.
4. Quitar a B → el período de B se borra, A conserva su id.
5. Editar un período cambiando el profesor → el id se mantiene, `professorId` cambia.
6. **Caso trampa de `courseValue`:** poner un `courseValue` a un período, guardar, después
   borrarlo del formulario y volver a guardar → debe quedar en `NULL`, no con el valor viejo.
7. Verificar que sigue rechazando períodos solapados del mismo profesor.
8. Correr una liquidación antes y después de un guardado sin cambios → mismo resultado.

### Riesgo

**Bajo.** Está contenido en una sola función de backend, no cambia el estado final de los
datos, y de paso elimina el race condition del `destroy` sin `await`. La trampa de
`courseValue` es el único punto donde un descuido introduciría un bug real — el paso 6 del
plan de verificación existe específicamente para eso.

---

## Referencias

| Qué | Dónde |
|---|---|
| `editById` (destroy + recreate) | `backend/app/services/courseService.js:140-148` |
| `createProfessorCourse` | `backend/app/services/courseService.js:77-80` |
| `checkOverlappingProfessorsPeriods` | `backend/app/services/courseService.js:52-75` |
| `paymentBelongToProfessor` (match por fecha) | `backend/app/services/courseService.js:9-21` |
| `getProfessorPeriodsInCourse` (devuelve ids) | `backend/app/services/courseService.js:23-50` |
| `calcProfessorsPayments` | `backend/app/services/courseService.js:317+` |
| Modelo `professorCourse` | `backend/app/db/models/professorCourse.js` |
| Asociaciones | `backend/app/db/index.js:66-69, 100` |
| Payload del frontend | `frontend/src/components/modal/createUpdateCourse.jsx:40-43, 61, 71` |
| Armado del período | `frontend/src/components/courses/professorInfo.jsx:42-61` |

---

## Apéndice: bug pre-existente adyacente (no relacionado con este cambio)

`createUpdateCourse.jsx:98`

```js
const removeCourseProfessor = professor =>
  setCourseProfessors(courseProfessors.filter(p => p.id !== professor.id));
```

Los períodos nuevos **no tienen `id`** (son `undefined`). Si se agregan dos profesores nuevos
sin guardar y se elimina uno, `undefined !== undefined` es `false` para ambos → **se eliminan
los dos**.

Es un bug del frontend que existe hoy y que este cambio no modifica, pero vive en el mismo
flujo. Se arregla filtrando por índice en vez de por `id`.
