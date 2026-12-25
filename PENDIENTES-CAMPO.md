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
| 10 | Compra en espera mientras se atiende a un cliente | Compra, Inicio | `app/transaccion/[tipo].tsx`, `db/enEspera.ts`, `db/index.ts`, `components/EnEspera.tsx` | ✔️ |
| 11 | Crear un producto sin salir de la compra | Compra, Nuevo producto | `app/transaccion/[tipo].tsx`, `components/BuscadorProducto.tsx`, `app/producto/nuevo.tsx` | ✔️ |
| 12 | Rediseñar el alta de producto | Nuevo producto, Ficha | `app/producto/nuevo.tsx`, `app/producto/[barcode].tsx`, `db/productos.ts` | ✔️ |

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

## 10. Compra en espera

**Levantado:** 2026-12-25

**Problema:** mientras se registra una factura llega un cliente. Hoy la compra
vive solo en la pantalla: salir la pierde, sin aviso.

**Propuesta:** el mismo mecanismo de la #9, con "Atender cliente" en la compra:
la deja en espera, abre una venta y al terminar vuelve a la compra.

**Diferencias con una venta en espera:**
- No resta stock ni lo suma: la mercadería entra recién al finalizar.
- Al retomar se conservan los costos y precios escritos a mano desde la factura,
  en vez de releerlos del catálogo.
- En Inicio se distingue de las ventas (ícono, color y proveedor).

**Decisión (2026-12-25):** si un cliente pide algo que está en la compra sin
finalizar, se avisa ("24 en una compra sin finalizar") y no se deja vender. Para
venderlo se finaliza lo cargado y se sigue la factura en otra compra.

**Aprobado (2026-12-25).** Columna `tipo` en `ventas_en_espera` (esquema v9).

---

## 11. Crear un producto sin salir de la compra

**Levantado:** 2026-12-25

**Hoy:** solo se ofrece crear al escanear un código desconocido. Al volver, el
producto no queda en la compra: hay que buscarlo o escanearlo de nuevo.

**Riesgo actual:** el alta pide "Stock inicial". Si ahí se pone la cantidad de la
factura y después se carga en la compra, el stock se suma dos veces.

**Propuesta:**
- En la compra, si el buscador no encuentra nada, ofrecer "Crear «texto»" con el
  nombre ya puesto.
- Al guardar, volver a la compra con el producto ya agregado y su costo.
- Viniendo de una compra, ocultar "Stock inicial": la cantidad va en la compra.

**Validado por el usuario (2026-12-25).** "Crear" se ofrece también cuando hay
resultados, porque el que falta puede parecerse a los que ya están. El precio
redondeado en el alta se respeta en la compra.

**Relación con otros pendientes:** la #10 se apoya en la #9. La #11 es
independiente, pero toca la misma pantalla: conviene hacerlas seguidas.

---

## 12. Rediseñar el alta de producto

**Levantado:** 2026-12-25 · **Validado por el usuario**

**Lo que se encontró revisando el código:**
1. "Precio fijo" no fija nada: el producto se guarda como "margen" y la primera
   compra recalcula el precio. En la ficha, "Modo" muestra un dato que no dice nada.
2. En modo margen no se puede redondear el precio sugerido.
3. Desde Catálogo (+) no se puede escanear ni escribir el código.
4. Si ahí se desmarca "sin código", se genera un INT- igual, pero el producto
   queda marcado como si tuviera código real.
5. "Guardar" no se bloquea: un doble toque en un producto sin código puede crearlo
   dos veces.
6. "Stock inicial" siempre visible: si se repite en la compra, duplica el stock.
7. Un costo escrito como "1.500" se guarda como 1,5.
8. No avisa si ya existe un producto con un nombre igual o parecido.

**Propuesta:**
- Un solo flujo de precio: costo → precio sugerido ya cargado y editable. Se quita
  el selector "margen / fijo"; el margen propio queda en "Más opciones".
- Código opcional: escanear, escribir o dejar vacío y la app genera uno interno
  (INT-). El escáner se usa poco, así que no se pide declarar nada.
- "Stock inicial" solo desde la carga inicial. Desde Catálogo se explica que la
  mercadería entra con una compra.
- Avisar si el nombre ya existe, limpiar los puntos de los montos y bloquear
  "Guardar" mientras guarda.
- En la ficha, quitar "Modo".

**Relación con otros pendientes:** la #11 abre esta misma pantalla. Hacer primero
la #12 y después la #11.

---

## Cruce entre pendientes

- **#1, #2 y #3** comparten el buscador. Orden: #1 → #2 → #3.
- **#4, #6 y #7** comparten `app/(tabs)/ajustes.tsx`: hacerlas juntas.
- **#3 y #5** no se pisan: el ranking de la #3 quedó en `db/destacados.ts`.
- **#5 y #6** quitan módulos nativos: hace falta un APK nuevo.
