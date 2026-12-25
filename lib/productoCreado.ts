// Entrega el producto elegido en el alta a la operación que la abrió. Expo Router
// no devuelve resultados al volver atrás, así que se deja acá y la operación lo
// toma al recuperar el foco. `para` evita que lo tome otra distinta.
type Entrega = {
  para: string;
  barcode: string;
  /** Recién creado: su precio se acaba de decidir y no hay que recalcularlo. */
  nuevo: boolean;
};

let entrega: Entrega | null = null;

export function entregarProducto(e: Entrega): void {
  entrega = e;
}

/** Devuelve lo entregado a esa operación, una sola vez. */
export function tomarProducto(para: string): Entrega | null {
  if (entrega?.para !== para) return null;
  const tomada = entrega;
  entrega = null;
  return tomada;
}
