// Operaciones en espera: ventas y compras a medio armar, guardadas solo en este
// teléfono. No son transacciones: no mueven stock, no cuentan en reportes ni se
// respaldan (por eso van en su propia tabla y fuera de TABLAS_SYNC).
//
// Una VENTA en espera aparta sus unidades: se restan de lo disponible para las
// demás ventas. Una COMPRA no toca lo disponible (la mercadería entra recién al
// finalizar) y conserva los costos y precios escritos a mano desde la factura.
import type { SQLiteDatabase } from 'expo-sqlite';
import type { LineaBorrador, Producto } from './types';
import { formatCOP, nowIso } from './util';

/** Unidades por código: apartadas por ventas o por ingresar de compras. */
export type Retenido = Record<string, number>;

export type TipoEnEspera = 'venta' | 'compra';

type LineaGuardada = {
  barcode: string;
  nombre: string;
  cantidad: number;
  precio: number; // precio de venta o, en compra, costo unitario
  precioVenta?: number; // solo compra: precio de venta sugerido/redondeado
};

type Fila = {
  id: string;
  tipo: TipoEnEspera;
  cliente: string | null; // en compra, el proveedor
  lineas: string; // JSON de LineaGuardada[]
  created_at: string;
  updated_at: string;
};

export type OperacionEnEspera = {
  id: string;
  tipo: TipoEnEspera;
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
 * Guarda el estado actual de la operación; sin productos, la quita. Es una sola
 * sentencia a propósito: se llama en cada cambio y abrir una transacción podría
 * chocar con la del respaldo, que corre en segundo plano.
 */
export async function guardarEnEspera(
  db: SQLiteDatabase,
  op: {
    id: string;
    tipo: TipoEnEspera;
    cliente: string;
    lineas: LineaBorrador[];
  }
): Promise<void> {
  const lineas: LineaGuardada[] = op.lineas
    .filter((l) => l.cantidad > 0)
    .map((l) => ({
      barcode: l.barcode,
      nombre: l.nombre,
      cantidad: l.cantidad,
      precio: l.precio_unitario_snapshot,
      precioVenta: op.tipo === 'compra' ? l.precio_venta_snapshot : undefined,
    }));
  if (lineas.length === 0) {
    await descartarEnEspera(db, op.id);
    return;
  }
  const ts = nowIso();
  await db.runAsync(
    `INSERT INTO ventas_en_espera (id, tipo, cliente, lineas, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       cliente = excluded.cliente,
       lineas = excluded.lineas,
       updated_at = excluded.updated_at`,
    op.id,
    op.tipo,
    op.cliente.trim() || null,
    JSON.stringify(lineas),
    ts,
    ts
  );
}

export async function descartarEnEspera(
  db: SQLiteDatabase,
  id: string
): Promise<void> {
  await db.runAsync('DELETE FROM ventas_en_espera WHERE id = ?', id);
}

/** Ventas y compras en espera, la más reciente primero. */
export async function listarEnEspera(
  db: SQLiteDatabase
): Promise<OperacionEnEspera[]> {
  const filas = await db.getAllAsync<Fila>(
    'SELECT * FROM ventas_en_espera ORDER BY updated_at DESC'
  );
  return filas.map((f) => {
    const lineas = leerLineas(f.lineas);
    return {
      id: f.id,
      tipo: f.tipo,
      cliente: f.cliente,
      updated_at: f.updated_at,
      nombres: lineas.map((l) => l.nombre),
      unidades: lineas.reduce((a, l) => a + l.cantidad, 0),
      total: lineas.reduce((a, l) => a + l.cantidad * l.precio, 0),
    };
  });
}

async function sumarUnidades(
  db: SQLiteDatabase,
  tipo: TipoEnEspera,
  exceptoId: string | null
): Promise<Retenido> {
  const filas = await db.getAllAsync<Fila>(
    'SELECT * FROM ventas_en_espera WHERE tipo = ?',
    tipo
  );
  const suma: Retenido = {};
  for (const f of filas) {
    if (f.id === exceptoId) continue;
    for (const l of leerLineas(f.lineas)) {
      suma[l.barcode] = (suma[l.barcode] ?? 0) + l.cantidad;
    }
  }
  return suma;
}

/** Unidades apartadas por las ventas en espera, sin contar la indicada. */
export function unidadesEnEspera(
  db: SQLiteDatabase,
  exceptoId: string | null
): Promise<Retenido> {
  return sumarUnidades(db, 'venta', exceptoId);
}

/** Unidades de compras sin finalizar: todavía no se pueden vender. */
export function unidadesPorIngresar(db: SQLiteDatabase): Promise<Retenido> {
  return sumarUnidades(db, 'compra', null);
}

/** El producto con `stock_actual` descontado de lo que está en espera. */
export function conDisponible(p: Producto, retenido: Retenido): Producto {
  const n = retenido[p.barcode] ?? 0;
  return n === 0
    ? p
    : { ...p, stock_actual: Math.max(0, p.stock_actual - n) };
}

/**
 * Retoma una operación en espera. La venta vuelve con los precios y el stock de
 * hoy; la compra, con los costos y precios tal como se escribieron. `avisos`
 * lista lo que cambió desde que se dejó. Devuelve null si ya no existe.
 */
export async function retomarEnEspera(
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
    if (fila.tipo === 'compra') {
      lineas.push({
        barcode: guardado.barcode,
        nombre: guardado.nombre,
        cantidad: l.cantidad,
        costo_snapshot: l.precio,
        precio_unitario_snapshot: l.precio,
        stock_actual: guardado.stock_actual,
        margen_pct_snapshot: guardado.margen_pct,
        precio_venta_snapshot: l.precioVenta,
      });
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
