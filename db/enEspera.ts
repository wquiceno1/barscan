// Ventas en espera: ventas a medio armar guardadas solo en este teléfono. No
// son transacciones: no mueven stock, no cuentan en reportes ni se respaldan
// (por eso van en su propia tabla y fuera de TABLAS_SYNC). Lo que contienen sí
// se resta de lo disponible para las demás ventas.
import type { SQLiteDatabase } from 'expo-sqlite';
import type { LineaBorrador, Producto } from './types';
import { formatCOP, nowIso } from './util';

/** Unidades retenidas por código. */
export type Retenido = Record<string, number>;

type LineaGuardada = {
  barcode: string;
  nombre: string;
  cantidad: number;
  precio: number;
};

type Fila = {
  id: string;
  cliente: string | null;
  lineas: string; // JSON de LineaGuardada[]
  created_at: string;
  updated_at: string;
};

export type VentaEnEspera = {
  id: string;
  cliente: string | null;
  updated_at: string;
  nombres: string[];
  unidades: number;
  total: number;
};

function leerLineas(json: string): LineaGuardada[] {
  try {
    const lineas = JSON.parse(json);
    return Array.isArray(lineas) ? lineas : [];
  } catch {
    return [];
  }
}

/**
 * Guarda el estado actual de la venta; sin productos, la quita. Es una sola
 * sentencia a propósito: se llama en cada cambio y abrir una transacción podría
 * chocar con la del respaldo, que corre en segundo plano.
 */
export async function guardarVentaEnEspera(
  db: SQLiteDatabase,
  venta: { id: string; cliente: string; lineas: LineaBorrador[] }
): Promise<void> {
  const lineas: LineaGuardada[] = venta.lineas
    .filter((l) => l.cantidad > 0)
    .map((l) => ({
      barcode: l.barcode,
      nombre: l.nombre,
      cantidad: l.cantidad,
      precio: l.precio_unitario_snapshot,
    }));
  if (lineas.length === 0) {
    await descartarVentaEnEspera(db, venta.id);
    return;
  }
  const ts = nowIso();
  await db.runAsync(
    `INSERT INTO ventas_en_espera (id, cliente, lineas, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       cliente = excluded.cliente,
       lineas = excluded.lineas,
       updated_at = excluded.updated_at`,
    venta.id,
    venta.cliente.trim() || null,
    JSON.stringify(lineas),
    ts,
    ts
  );
}

export async function descartarVentaEnEspera(
  db: SQLiteDatabase,
  id: string
): Promise<void> {
  await db.runAsync('DELETE FROM ventas_en_espera WHERE id = ?', id);
}

/** Ventas en espera, la más reciente primero. */
export async function listarVentasEnEspera(
  db: SQLiteDatabase
): Promise<VentaEnEspera[]> {
  const filas = await db.getAllAsync<Fila>(
    'SELECT * FROM ventas_en_espera ORDER BY updated_at DESC'
  );
  return filas.map((f) => {
    const lineas = leerLineas(f.lineas);
    return {
      id: f.id,
      cliente: f.cliente,
      updated_at: f.updated_at,
      nombres: lineas.map((l) => l.nombre),
      unidades: lineas.reduce((a, l) => a + l.cantidad, 0),
      total: lineas.reduce((a, l) => a + l.cantidad * l.precio, 0),
    };
  });
}

/** Unidades retenidas por las ventas en espera, sin contar la indicada. */
export async function unidadesEnEspera(
  db: SQLiteDatabase,
  exceptoId: string | null
): Promise<Retenido> {
  const filas = await db.getAllAsync<Fila>('SELECT * FROM ventas_en_espera');
  const retenido: Retenido = {};
  for (const f of filas) {
    if (f.id === exceptoId) continue;
    for (const l of leerLineas(f.lineas)) {
      retenido[l.barcode] = (retenido[l.barcode] ?? 0) + l.cantidad;
    }
  }
  return retenido;
}

/** El producto con `stock_actual` descontado de lo que está en espera. */
export function conDisponible(p: Producto, retenido: Retenido): Producto {
  const n = retenido[p.barcode] ?? 0;
  return n === 0
    ? p
    : { ...p, stock_actual: Math.max(0, p.stock_actual - n) };
}

/**
 * Retoma una venta en espera con los precios y el stock de hoy. `avisos` lista
 * lo que cambió desde que se dejó. Devuelve null si ya no existe.
 */
export async function retomarVentaEnEspera(
  db: SQLiteDatabase,
  id: string
): Promise<{
  cliente: string;
  lineas: LineaBorrador[];
  avisos: string[];
} | null> {
  const fila = await db.getFirstAsync<Fila>(
    'SELECT * FROM ventas_en_espera WHERE id = ?',
    id
  );
  if (!fila) return null;

  const retenido = await unidadesEnEspera(db, id);
  const lineas: LineaBorrador[] = [];
  const avisos: string[] = [];
  for (const l of leerLineas(fila.lineas)) {
    const guardado = await db.getFirstAsync<Producto>(
      'SELECT * FROM productos WHERE barcode = ? AND activo = 1',
      l.barcode
    );
    if (!guardado) {
      avisos.push(`${l.nombre}: ya no está en el catálogo, se quitó.`);
      continue;
    }
    const p = conDisponible(guardado, retenido);
    if (p.stock_actual <= 0) {
      avisos.push(`${p.nombre}: ya no hay stock, se quitó.`);
      continue;
    }
    if (p.stock_actual < l.cantidad) {
      avisos.push(`${p.nombre}: solo quedan ${p.stock_actual}.`);
    }
    if (p.precio !== l.precio) {
      avisos.push(
        `${p.nombre}: el precio pasó de ${formatCOP(l.precio)} a ${formatCOP(p.precio)}.`
      );
    }
    lineas.push({
      barcode: p.barcode,
      nombre: p.nombre,
      cantidad: Math.min(l.cantidad, p.stock_actual),
      costo_snapshot: p.costo,
      precio_unitario_snapshot: p.precio,
      stock_actual: p.stock_actual,
      margen_pct_snapshot: p.margen_pct,
    });
  }
  return { cliente: fila.cliente ?? '', lineas, avisos };
}
