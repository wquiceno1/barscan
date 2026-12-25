import type { SQLiteDatabase } from 'expo-sqlite';
import { hoySemanaStr, hoyStr, sumarDias } from '../lib/fecha';
import { getConfig, setConfig } from './configuracion';
import { conDisponible, type Retenido } from './enEspera';
import type { Producto } from './types';

const CLAVE = 'destacados_semana';
const DIAS_RANKING = 30;
// Se guardan más de los que se muestran: si uno se agota, entra el siguiente
// sin recalcular el ranking.
const MAX_CANDIDATOS = 30;

type ListaSemanal = { semana: string; barcodes: string[] };

function leerLista(valor: string | null): ListaSemanal | null {
  if (!valor) return null;
  try {
    const lista = JSON.parse(valor) as Partial<ListaSemanal>;
    return typeof lista.semana === 'string' && Array.isArray(lista.barcodes)
      ? { semana: lista.semana, barcodes: lista.barcodes }
      : null;
  } catch {
    return null;
  }
}

/** Ranking por unidades vendidas. Las devoluciones (cantidad < 0) se netean. */
async function calcularRanking(db: SQLiteDatabase): Promise<string[]> {
  const filas = await db.getAllAsync<{ barcode: string }>(
    `SELECT i.barcode
       FROM transacciones t
       JOIN transaccion_items i ON i.transaccion_id = t.id
       JOIN productos p ON p.barcode = i.barcode
      WHERE t.tipo = 'venta' AND t.fecha_hora >= ? AND p.activo = 1
      GROUP BY i.barcode
     HAVING SUM(i.cantidad) > 0
      ORDER BY SUM(i.cantidad) DESC, p.nombre COLLATE NOCASE ASC
      LIMIT ?`,
    `${sumarDias(hoyStr(), -DIAS_RANKING)}T00:00:00`,
    MAX_CANDIDATOS
  );
  return filas.map((f) => f.barcode);
}

/** Ranking de la semana en curso: se calcula una vez y queda fijo hasta el lunes. */
async function rankingSemanal(db: SQLiteDatabase): Promise<string[]> {
  const semana = hoySemanaStr();
  const guardada = leerLista(await getConfig(db, CLAVE));
  if (guardada?.semana === semana) return guardada.barcodes;

  const barcodes = await calcularRanking(db);
  // Sin ventas recientes no se guarda: una lista vacía quedaría fija toda la
  // semana aunque se empiece a vender hoy.
  if (barcodes.length > 0) {
    await setConfig(db, CLAVE, JSON.stringify({ semana, barcodes }));
  }
  return barcodes;
}

/**
 * Productos más vendidos que hoy se pueden vender (activos y con stock). Solo
 * el orden queda fijo por semana: nombre, precio y stock se leen al momento, y
 * al stock se le resta lo `retenido` por otras ventas en espera.
 */
export async function productosDestacados(
  db: SQLiteDatabase,
  retenido: Retenido = {},
  limite = 10
): Promise<Producto[]> {
  const barcodes = await rankingSemanal(db);
  if (barcodes.length === 0) return [];

  const productos = await db.getAllAsync<Producto>(
    `SELECT * FROM productos
      WHERE activo = 1 AND stock_actual > 0
        AND barcode IN (${barcodes.map(() => '?').join(', ')})`,
    barcodes
  );
  const porCodigo = new Map(
    productos
      .map((p) => conDisponible(p, retenido))
      .filter((p) => p.stock_actual > 0)
      .map((p) => [p.barcode, p])
  );
  return barcodes
    .map((b) => porCodigo.get(b))
    .filter((p): p is Producto => p != null)
    .slice(0, limite);
}
