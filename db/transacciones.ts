import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';
import type {
  LineaBorrador,
  TipoTransaccion,
  Transaccion,
  TransaccionItem,
} from './types';
import type { CategoriaTx, SubcatDeduccion } from './salidas';
import { descartarVentaEnEspera, unidadesEnEspera } from './enEspera';
import { newId, normalizarBusqueda, nowIso, sqlNormalizar } from './util';

export type NuevaTransaccion = {
  tipo: TipoTransaccion;
  cliente_proveedor?: string | null;
  motivo?: string | null;
  // Salida sin venta (colegio/deducción): se guarda como 'ajuste' pero con
  // categoría; resta stock y su `total` es el valor de lo que salió.
  // Devolución/cambio: 'venta' + categoria 'devolucion' con líneas negativas.
  categoria?: CategoriaTx | null;
  subcategoria?: SubcatDeduccion | null;
  lineas: LineaBorrador[];
  // Venta en espera de la que sale esta transacción: se quita al guardar.
  enEsperaId?: string | null;
};

/** La venta pide más de lo disponible; `message` se puede mostrar tal cual. */
export class StockInsuficienteError extends Error {}

/**
 * Revisa una venta contra el stock real menos lo que retienen otras ventas en
 * espera: lo que muestra la pantalla se leyó al agregar y pudo cambiar.
 */
async function verificarStock(
  db: SQLiteDatabase,
  t: NuevaTransaccion
): Promise<void> {
  const retenido = await unidadesEnEspera(db, t.enEsperaId ?? null);
  for (const l of t.lineas) {
    const row = await db.getFirstAsync<{ stock_actual: number }>(
      'SELECT stock_actual FROM productos WHERE barcode = ?',
      l.barcode
    );
    const enEspera = retenido[l.barcode] ?? 0;
    const disponible = Math.max(0, (row?.stock_actual ?? 0) - enEspera);
    if (l.cantidad > disponible) {
      throw new StockInsuficienteError(
        `${l.nombre}: pediste ${l.cantidad} y hay ${disponible} disponibles` +
          (enEspera > 0 ? ` (${enEspera} en otra venta en espera).` : '.')
      );
    }
  }
}

/** Delta de stock que aplica una línea según el tipo de transacción. */
function deltaStock(
  tipo: TipoTransaccion,
  cantidad: number,
  esSalida: boolean
): number {
  if (tipo === 'venta') return -cantidad;
  if (esSalida) return -cantidad; // salida categorizada: unidades positivas que restan
  return cantidad; // compra (+) y ajuste de corrección (± según cantidad)
}

/**
 * Persiste una transacción con sus ítems y aplica el stock, todo de forma
 * atómica. Guarda snapshot de costo/precio por línea. Devuelve el id.
 */
export async function finalizarTransaccion(
  db: SQLiteDatabase,
  t: NuevaTransaccion
): Promise<string> {
  const id = newId();
  const ts = nowIso();
  // Salida categorizada (colegio/deducción): persiste como 'ajuste' pero, a
  // diferencia del ajuste de corrección, sí lleva total (el valor de la salida).
  // Solo colegio/deducción son "salidas" (restan stock con total > 0). Una
  // devolución es una venta con líneas negativas, no una salida.
  const esSalida = t.categoria === 'colegio' || t.categoria === 'deduccion';
  const esCorreccion = t.tipo === 'ajuste' && !esSalida;
  const total = esCorreccion
    ? 0
    : t.lineas.reduce(
        (acc, l) => acc + l.cantidad * l.precio_unitario_snapshot,
        0
      );

  await db.withTransactionAsync(async () => {
    // Las devoluciones son ventas con líneas negativas y ya validan su stock.
    if (t.tipo === 'venta' && t.categoria == null) await verificarStock(db, t);
    if (t.enEsperaId) await descartarVentaEnEspera(db, t.enEsperaId);

    await db.runAsync(
      `INSERT INTO transacciones
         (id, tipo, fecha_hora, cliente_proveedor, motivo, categoria,
          subcategoria, total, created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      id,
      t.tipo,
      ts,
      t.cliente_proveedor ?? null,
      t.motivo ?? null,
      t.categoria ?? null,
      t.subcategoria ?? null,
      total,
      ts,
      ts
    );

    for (const l of t.lineas) {
      await db.runAsync(
        `INSERT INTO transaccion_items
           (id, transaccion_id, barcode, nombre_snapshot, cantidad,
            costo_snapshot, precio_unitario_snapshot, subtotal, synced)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        newId(),
        id,
        l.barcode,
        l.nombre,
        l.cantidad,
        l.costo_snapshot ?? null,
        l.precio_unitario_snapshot,
        l.cantidad * l.precio_unitario_snapshot
      );

      await db.runAsync(
        `UPDATE productos
           SET stock_actual = stock_actual + ?, updated_at = ?, synced = 0
         WHERE barcode = ?`,
        deltaStock(t.tipo, l.cantidad, esSalida),
        ts,
        l.barcode
      );

      // En compras, el costo de la línea pasa a ser el costo del producto, y
      // el precio de venta se actualiza al sugerido/confirmado en la UI
      // (calculado con margen y editable ahí mismo para redondear).
      if (t.tipo === 'compra' && l.costo_snapshot != null) {
        await db.runAsync(
          `UPDATE productos
             SET costo = ?, precio = ?, updated_at = ?, synced = 0
           WHERE barcode = ?`,
          l.costo_snapshot,
          l.precio_venta_snapshot ?? l.costo_snapshot,
          ts,
          l.barcode
        );
      }
    }
  });

  return id;
}

/**
 * Registra un cambio/devolución como una `venta` con categoria = 'devolucion':
 * las líneas de `devuelve` van con cantidad negativa (el producto vuelve al stock
 * y resta de las ventas) y las de `lleva` con cantidad positiva (venta normal).
 * El `total` de la transacción es el neto (lleva − devuelve). Reusa
 * `finalizarTransaccion`. Devuelve el id.
 */
export function registrarCambio(
  db: SQLiteDatabase,
  cambio: {
    devuelve: LineaBorrador[];
    lleva?: LineaBorrador[];
    cliente?: string | null;
  }
): Promise<string> {
  const lineas: LineaBorrador[] = [
    ...cambio.devuelve.map((l) => ({ ...l, cantidad: -Math.abs(l.cantidad) })),
    ...(cambio.lleva ?? []).map((l) => ({ ...l, cantidad: Math.abs(l.cantidad) })),
  ];
  return finalizarTransaccion(db, {
    tipo: 'venta',
    categoria: 'devolucion',
    cliente_proveedor: cambio.cliente?.trim() || null,
    lineas,
  });
}

export type FiltroHistorial = {
  tipo?: TipoTransaccion;
  desde?: string; // ISO
  hasta?: string; // ISO
  // Cliente o proveedor elegido en el buscador del historial: las grafías con
  // que se cargó (ver `listarContrapartes`) y el tipo de operación en el que
  // figura. El tipo hace falta porque en los ajustes `cliente_proveedor` guarda
  // el motivo, no una persona.
  contraparte?: { nombres: string[]; tipo: 'venta' | 'compra' };
  // Producto: texto (nombre) o código escaneado. Empareja transacciones que
  // tengan al menos una línea con ese producto, por barcode exacto (scan) o por
  // nombre_snapshot con LIKE tokenizado (texto, palabras en cualquier orden).
  producto?: string;
  // Producto exacto elegido en el buscador: solo por barcode, así encuentra sus
  // operaciones aunque el producto se haya renombrado después.
  barcode?: string;
  // Tope de filas devueltas (la pantalla de anulación no necesita el historial
  // completo, solo lo bastante reciente para encontrar el movimiento).
  limite?: number;
};

export async function listarTransacciones(
  db: SQLiteDatabase,
  filtro: FiltroHistorial = {}
): Promise<Transaccion[]> {
  const where: string[] = [];
  const params: SQLiteBindValue[] = [];
  if (filtro.tipo) {
    where.push('tipo = ?');
    params.push(filtro.tipo);
  }
  if (filtro.desde) {
    where.push('fecha_hora >= ?');
    params.push(filtro.desde);
  }
  if (filtro.hasta) {
    where.push('fecha_hora <= ?');
    params.push(filtro.hasta);
  }
  if (filtro.contraparte && filtro.contraparte.nombres.length > 0) {
    const { nombres, tipo } = filtro.contraparte;
    where.push(
      `tipo = ? AND cliente_proveedor IN (${nombres.map(() => '?').join(', ')})`
    );
    params.push(tipo, ...nombres);
  }
  if (filtro.barcode) {
    where.push(
      `EXISTS (
         SELECT 1 FROM transaccion_items ti
         WHERE ti.transaccion_id = transacciones.id AND ti.barcode = ?
       )`
    );
    params.push(filtro.barcode);
  }
  if (filtro.producto && filtro.producto.trim().length > 0) {
    const term = filtro.producto.trim();
    // barcode exacto (scan) OR cada palabra del nombre presente (texto).
    const tokens = normalizarBusqueda(term).split(/\s+/).filter(Boolean);
    const nombreConds = tokens
      .map(() => `${sqlNormalizar('ti.nombre_snapshot')} LIKE ?`)
      .join(' AND ');
    where.push(
      `EXISTS (
         SELECT 1 FROM transaccion_items ti
         WHERE ti.transaccion_id = transacciones.id
           AND (ti.barcode = ? OR (${nombreConds}))
       )`
    );
    params.push(term);
    for (const t of tokens) params.push(`%${t}%`);
  }
  const sql =
    'SELECT * FROM transacciones' +
    (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
    ' ORDER BY fecha_hora DESC' +
    (filtro.limite ? ' LIMIT ?' : '');
  if (filtro.limite) params.push(filtro.limite);
  return db.getAllAsync<Transaccion>(sql, ...params);
}

/** Cliente (en ventas) o proveedor (en compras) cargado en alguna operación. */
export type Contraparte = {
  /** Grafía más reciente, para mostrar. */
  nombre: string;
  tipo: 'venta' | 'compra';
  /** Grafías que se toman como la misma persona (mayúsculas, acentos, espacios). */
  nombres: string[];
  operaciones: number;
};

/**
 * Clientes y proveedores distintos del historial. Solo ventas (incluye los
 * cambios, que se guardan como venta) y compras: en los ajustes
 * `cliente_proveedor` guarda el motivo. Las grafías se agrupan en JS para
 * conservar las exactas (el filtro `contraparte` las usa tal cual) y mostrar
 * la más reciente.
 */
export async function listarContrapartes(
  db: SQLiteDatabase
): Promise<Contraparte[]> {
  const filas = await db.getAllAsync<{
    nombre: string;
    tipo: 'venta' | 'compra';
    n: number;
  }>(
    `SELECT cliente_proveedor AS nombre, tipo, COUNT(*) AS n,
            MAX(fecha_hora) AS ultima
       FROM transacciones
      WHERE tipo IN ('venta', 'compra')
        AND cliente_proveedor IS NOT NULL
        AND trim(cliente_proveedor) <> ''
      GROUP BY cliente_proveedor, tipo
      ORDER BY ultima DESC`
  );
  // Vienen de la más reciente a la más vieja: la primera grafía de cada grupo
  // es la última que se usó.
  const grupos = new Map<string, Contraparte>();
  for (const f of filas) {
    const clave = `${f.tipo}|${normalizarBusqueda(f.nombre.trim())}`;
    const grupo = grupos.get(clave);
    if (grupo) {
      grupo.nombres.push(f.nombre);
      grupo.operaciones += f.n;
    } else {
      grupos.set(clave, {
        nombre: f.nombre.trim(),
        tipo: f.tipo,
        nombres: [f.nombre],
        operaciones: f.n,
      });
    }
  }
  return [...grupos.values()];
}

export async function getTransaccion(
  db: SQLiteDatabase,
  id: string
): Promise<{ tx: Transaccion; items: TransaccionItem[] } | null> {
  const tx = await db.getFirstAsync<Transaccion>(
    'SELECT * FROM transacciones WHERE id = ?',
    id
  );
  if (!tx) return null;
  const items = await db.getAllAsync<TransaccionItem>(
    'SELECT * FROM transaccion_items WHERE transaccion_id = ?',
    id
  );
  return { tx, items };
}

export type ResumenAnulacion = {
  tipo: TipoTransaccion;
  fecha_hora: string;
  total: number;
  lineas: number;
  productos: number;
};

/**
 * Anula una operación: revierte el stock que aplicó, borra la transacción con
 * sus ítems y deja una lápida por cada documento para que el respaldo replique
 * el borrado en Firestore (ver migración v7). Todo atómico.
 *
 * OJO: en una compra, `finalizarTransaccion` pisa el costo y el precio del
 * producto y el valor anterior no se guarda en ninguna parte, así que anularla
 * NO los devuelve: hay que corregirlos a mano si hace falta. El stock sí vuelve
 * exactamente a donde estaba.
 */
export async function anularTransaccion(
  db: SQLiteDatabase,
  id: string
): Promise<ResumenAnulacion> {
  const encontrada = await getTransaccion(db, id);
  if (!encontrada) throw new Error('La operación ya no existe.');
  const { tx, items } = encontrada;

  // Un ajuste que sanó el libro es la contraparte contable de un faltante:
  // borrarlo dejaría el faltante apuntando a la nada y el stock descuadrado.
  const ligado = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM faltantes WHERE ajuste_id = ?',
    id
  );
  if ((ligado?.n ?? 0) > 0) {
    throw new Error(
      'Este ajuste corrigió un faltante registrado. Resuelve el faltante antes de anularlo.'
    );
  }

  const ts = nowIso();
  const esSalida = tx.categoria === 'colegio' || tx.categoria === 'deduccion';

  await db.withTransactionAsync(async () => {
    for (const l of items) {
      // Revertir = aplicar el delta opuesto al que puso `finalizarTransaccion`,
      // reusando la misma función para no duplicar la regla de signos.
      await db.runAsync(
        `UPDATE productos
           SET stock_actual = stock_actual - ?, updated_at = ?, synced = 0
         WHERE barcode = ?`,
        deltaStock(tx.tipo, l.cantidad, esSalida),
        ts,
        l.barcode
      );
      await db.runAsync(
        `INSERT OR REPLACE INTO eliminaciones
           (coleccion, doc_id, created_at, synced)
         VALUES ('transaccion_items', ?, ?, 0)`,
        l.id,
        ts
      );
    }

    await db.runAsync(
      'DELETE FROM transaccion_items WHERE transaccion_id = ?',
      id
    );
    await db.runAsync('DELETE FROM transacciones WHERE id = ?', id);
    await db.runAsync(
      `INSERT OR REPLACE INTO eliminaciones
         (coleccion, doc_id, created_at, synced)
       VALUES ('transacciones', ?, ?, 0)`,
      id,
      ts
    );
  });

  return {
    tipo: tx.tipo,
    fecha_hora: tx.fecha_hora,
    total: tx.total,
    lineas: items.length,
    productos: new Set(items.map((l) => l.barcode)).size,
  };
}
