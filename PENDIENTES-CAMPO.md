# Pendientes levantados en campo

Mejoras que surgen del uso real de la app (v1.0.10 en adelante). Primero se
registran todas; después se revisan juntas para confirmar que no choquen entre
sí, y recién ahí se implementan.

**Estados:** 📝 registrado · ✅ aprobado · 🔧 en curso · ✔️ hecho · ❌ descartado

| # | Mejora | Pantallas | Archivos que toca | Estado |
|---|---|---|---|---|
| 1 | Ocultar productos sin stock en el buscador de ventas | Venta | `db/productos.ts`, `components/BuscadorProducto.tsx`, `app/transaccion/[tipo].tsx` | ✔️ |
| 2 | Agregar varios productos distintos en una sola búsqueda | Venta | `components/BuscadorProducto.tsx`, `app/transaccion/[tipo].tsx` | ✔️ |
| 3 | Grilla con los 10 más vendidos al abrir el buscador | Venta | `db/destacados.ts` (nuevo), `components/BuscadorProducto.tsx`, `app/transaccion/[tipo].tsx` | ✔️ |
| 4 | Ocultar la carga inicial del catálogo en un acordeón | Ajustes | `app/(tabs)/ajustes.tsx` | ✔️ |
| 5 | Quitar los reportes imprimibles (PDF) | Reportes | `app/(tabs)/reportes.tsx`, `lib/reportePdf.ts`, `db/reportes.ts`, `package.json` | ✔️ |
| 6 | Quitar el ingreso con huella | Ajustes, Recuperar respaldo | `lib/auth.ts`, `app/(tabs)/ajustes.tsx`, `components/RecuperarGate.tsx`, `app.json`, `package.json` | ✔️ |
| 7 | Mover "Reconstruir respaldo completo" a "Avanzado" | Ajustes | `app/(tabs)/ajustes.tsx`, `lib/backup.ts` | ✔️ |
| 8 | Transportes agrupados y navegables por mes | Transporte | `app/transporte.tsx` | ✔️ |
| 9 | Atender a otro cliente sin cerrar la venta en curso | Venta, Inicio | `app/transaccion/[tipo].tsx`, `components/BuscadorProducto.tsx`, `db/` (tabla nueva), `app/(tabs)/index.tsx` | ✔️ |

---

## 1. Ocultar productos sin stock en el buscador de ventas

**Levantado:** 2026-12-25

**Problema:** al buscar "Arepas" en una venta salen los dos tipos, aunque uno
esté en 0. Ese resultado es ruido: no se puede vender.

**Hoy:** el buscador lista todos los productos activos. Si se elige uno en 0, la
venta lo rechaza con el aviso "Sin stock disponible".

**Propuesta:**
- Agregar a `listarProductos` una opción `soloConStock` (`stock_actual > 0`),
  apagada por defecto.
- Agregar a `BuscadorProducto` una prop que la active, y usarla en venta.
- Si la búsqueda solo encuentra productos en 0, mostrar "Sin stock: Arepa X" en
  lugar de "Sin resultados". Así no parece que el producto no existe y nadie lo
  crea duplicado.

**Dónde NO debe aplicar** (el buscador es compartido):
- **Compra:** lo agotado es justamente lo que se repone.
- **Ajuste:** hay que poder corregir un producto que figura en 0.
- **Cambio → Devuelve:** el cliente puede devolver algo que ya se agotó.
- **Catálogo e Historial:** no usan este buscador, pero sí `listarProductos`;
  con la opción apagada por defecto no cambian.

**Sin cambios:** el escáner. Al escanear un producto en 0 se sigue avisando "Sin
stock disponible".

**Decisión (2026-12-25):** de momento solo en Venta. Salida y Cambio → Lleva
quedan como están, aunque también rechazan productos sin stock.

**Relación con otros pendientes:** comparte archivos con la #2 (ver ahí).

---

## 2. Agregar varios productos distintos en una sola búsqueda

**Levantado:** 2026-12-25

**Problema:** al buscar "Helado" salen 6 tipos. Si el cliente lleva 3 distintos,
hay que abrir el buscador y escribir "Helado" 3 veces.

**Hoy:** al tocar un producto se agrega y el buscador se cierra. Al reabrirlo,
la búsqueda arranca vacía.

**Propuesta:**
- Tocar la fila sigue igual: agrega y cierra.
- Un botón **+** en cada fila agrega una unidad y deja el buscador abierto, con
  la búsqueda intacta.
- La fila muestra cuántas unidades ya hay en la venta, y el **+** se desactiva
  al llegar al stock.
- Lo agregado entra directo a la venta: cerrar el buscador no lo deshace.

**Decisión (2026-12-25):** botón **+** en cada fila. Se descartaron las casillas
con "Agregar (3)": suman un toque a la venta de un solo producto y no permiten
elegir cantidades.

**Dónde aplica:** Venta. Las demás pantallas siguen con el buscador actual. En
Ajuste, además, un **+** no tendría sentido: la línea arranca en 0 y la cantidad
es una diferencia, no unidades.

**Relación con otros pendientes:** toca los mismos archivos que la #1, sin
contradecirla: la #1 decide qué filas se ven y la #2 qué pasa al tocarlas.
Conviene implementarlas seguidas, primero la #1.

---

## 3. Grilla con los 10 más vendidos al abrir el buscador

**Levantado:** 2026-12-25

**Problema:** para vender lo de siempre hay que escribir el nombre cada vez.

**Hoy:** al abrir el buscador sale el teclado y, debajo del campo, la lista
completa de productos en orden alfabético.

**Pedido:** antes de escribir, mostrar los 10 más vendidos del mes en tarjetas
(no en lista) con nombre, stock y precio, para agregar uno o varios directo a la
venta.

**Propuesta:**
- Grilla de 2 columnas: nombre (hasta 2 líneas), precio destacado y stock. Los
  productos no tienen foto, así que lo visual sale del tamaño y el color.
- Mismos gestos que la #2: tocar la tarjeta agrega y cierra; el **+** agrega y
  deja el buscador abierto, con el contador de unidades.
- Al escribir, la grilla deja lugar a los resultados; al borrar, vuelve.
- En Venta desaparece la lista completa: sin texto se ve solo la grilla
  (decisión 2026-12-25). Compra, Ajuste, Salida y Cambio la conservan.
- Solo productos activos y con stock (regla de la #1).
- Ranking por unidades vendidas en los últimos 30 días (decisión 2026-12-25).

**Lista semanal (decisión 2026-12-25):** el ranking se calcula una vez por semana
y queda fijo hasta la siguiente.
- Se arma al iniciar la primera venta de la semana (lunes a domingo) y se guarda
  en `configuracion`, con la fecha de esa semana.
- Se guardan 30 códigos en orden, no 10: si uno se agota, entra el siguiente sin
  recalcular.
- Solo se congela **el orden**. Nombre, precio y stock se leen al momento, con
  una consulta por código de esos 30 productos. Congelarlos mostraría precios y
  stock viejos.
- Si no hay ventas en los últimos 30 días, no se guarda lista y se muestra una
  ayuda para buscar por nombre.
- Costo aceptado: un producto que se pone de moda el martes entra el lunes.

**Rendimiento:** la consulta va a la base del teléfono (SQLite), no a Firestore:
no usa internet ni suma consultas a la nube. Medida en un computador con datos
simulados (54.750 ventas al año, 164.017 ítems): 11 ms. Falta medirla en el
teléfono, que es más lento.

**Técnico:** `productosVendidos` (`db/reportes.ts`) ya calcula el ranking y
descuenta devoluciones, pero no trae stock ni filtra activos. Conviene una
consulta aparte, sin tocar el reporte.

**Decisión (2026-12-25):** al tocar "Nueva venta" se abre el buscador solo, con la
grilla a la vista y sin teclado. El teclado aparece al tocar el campo. Para
escanear hay que cerrar el buscador primero.

**Relación con otros pendientes:** depende de la #1 (solo con stock) y de la #2
(botón **+** y contador). Orden: #1 → #2 → #3.

**Validado (2026-12-25):** #1, #2 y #3 probadas por el usuario en su teléfono, con
una copia de los datos reales en Expo Go.

---

## 4. Ocultar la carga inicial del catálogo

**Levantado:** 2026-12-25

**Hoy:** ocupa una tarjeta completa en Ajustes, aunque es para el primer arranque.

**Propuesta:** moverla a un acordeón **"Avanzado"** al final de Ajustes, cerrado
por defecto, igual que el de Porcentajes. La pantalla de carga no cambia.

**Agregado (2026-12-25):** "Anular un movimiento" también pasa a "Avanzado".

---

## 5. Quitar los reportes imprimibles (PDF)

**Levantado:** 2026-12-25

**Se quita:** la sección de Reportes con sus 4 botones, `lib/reportePdf.ts`,
`inventarioInicial` (`db/reportes.ts`) y las dependencias `expo-print` y
`expo-sharing`.

**Se conserva:** `productosVendidos`, que usa Ventas por producto, y el estilo
`pdfHelp`, que usa la tarjeta de esa sección (conviene renombrarlo).

**Se pierde:** el listado de inventario inicial, que hoy solo existe en ese PDF.
Los movimientos con los que se calcula siguen en la base.

---

## 6. Quitar el ingreso con huella

**Levantado:** 2026-12-25

**Se quita:** las funciones de huella de `lib/auth.ts`, los botones y avisos en
Ajustes y en Recuperar respaldo, los permisos y plugins de `app.json`, y las
dependencias `expo-local-authentication` y `expo-secure-store`.

**No afecta la sesión:** la guarda Firebase en AsyncStorage, aparte de la huella.

**Antes de instalar la versión nueva:** en Ajustes → Respaldo, si aparece
"Desactivar huella", tocarlo. Borra el correo y la contraseña guardados
(cifrados) en el teléfono. Pueden estar guardados sin haberlo activado: Recuperar
respaldo los guarda solo, sin preguntar.

**Cierra** las pruebas de huella de `docs/respaldo-pendientes.md`.

---

## 7. Mover "Reconstruir respaldo completo" a "Avanzado"

**Levantado:** 2026-12-25

**Hoy:** marca todo como pendiente y lo vuelve a subir a Firestore.

**A tener en cuenta:** es la única forma de volver a subir todo si se daña o se
borra el respaldo en la nube. El respaldo normal solo sube cambios nuevos.

**Decisión (2026-12-25):** no se borra; se mueve al acordeón "Avanzado" de la #4.

**De paso:** borrar `vaciarRespaldoRemoto` (`lib/backup.ts`) y
`vaciarDatosLocales` (`db/mantenimiento.ts`). Nadie las usa, y una borra toda la
nube.

**Aprobado (2026-12-25):** #4, #6 y #7, con visto bueno del usuario.

---

## 8. Transportes por mes

**Levantado:** 2026-12-25

**Problema:** los transportes salen en una sola lista larga, sin separar por
fecha.

**Solución:** selector de mes con flechas, como en Historial. Solo se ven los
registros de ese mes, con el total y la cantidad. Al guardar uno con fecha de
otro mes, la pantalla salta a ese mes.

**Relación con otros pendientes:** ninguna.

---

## 9. Atender a otro cliente sin cerrar la venta en curso

**Levantado:** 2026-12-25

**Problema:** el cliente X todavía está eligiendo y llega Y, que quiere una sola
cosa. Hoy hay que cerrar la venta de X incompleta o dejar la de Y sin registrar.

**Hoy en el código:**
- La venta en curso vive solo en la memoria de la pantalla. Al salir se pierde,
  sin aviso.
- El tope de stock usa el valor leído al agregar cada producto. Al finalizar no
  se vuelve a revisar: con dos ventas abiertas, el stock podría quedar negativo.

**Ideas del usuario:** (1) guardar la venta como borrador y retomarla; (2) abrir
una venta express dentro de la venta y volver.

**Propuesta: ventas en espera** (la 2 como experiencia, la 1 como base)
- Botón "Atender a otro" en la venta: deja a X en espera y abre una venta vacía.
- Al finalizar la de Y, vuelve sola a la de X, tal como estaba.
- La venta en curso se guarda sola en el teléfono. Si se sale de la pantalla o se
  cierra la app, queda en espera y se retoma desde Inicio.
- Una venta en espera no descuenta stock, no cuenta en reportes y no se sube a la
  nube. Va en una tabla propia, porque `configuracion` se respalda completa.
- Al finalizar siempre se revisa el stock real.

**Decisión (2026-12-25):** lo que está en espera se resta de lo disponible para
las demás ventas. Se retoma a mano desde Inicio; solo al terminar o descartar la
venta de Y se vuelve automáticamente a la de X.

**Paso 1, validado por el usuario (2026-12-25):** guardado automático, lista en
Inicio para retomar o descartar, resta del stock y control de stock al finalizar.
Tabla local `ventas_en_espera` (esquema v8), sin respaldo.

**Paso 2, validado por el usuario (2026-12-25):** "Atender a otro", "N en espera"
y descartar, en una fila bajo el buscador de la venta. Una sola pantalla cambia
de venta por dentro, para que nunca haya dos guardando a la vez.

**Límite conocido:** Salida y Cambio no descuentan lo que está en espera. Si se
llevan ese stock, la venta en espera avisa al retomarla o al finalizar.

**Relación con otros pendientes:** toca los archivos de #1, #2 y #3, ya hechas.
El stock del buscador y de la grilla tendría que contar lo que está en espera.

---

## Cruce entre pendientes

- **#1, #2 y #3** comparten el buscador. Orden: #1 → #2 → #3.
- **#4, #6 y #7** comparten `app/(tabs)/ajustes.tsx`: hacerlas juntas.
- **#3 y #5** no se pisan: el ranking de la #3 quedó en `db/destacados.ts`.
- **#5 y #6** quitan módulos nativos: hace falta un APK nuevo.
