import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { Button, EmptyState, Input } from './ui';
import { productosDestacados } from '../db/destacados';
import { conDisponible, type Retenido } from '../db/enEspera';
import { listarProductos } from '../db/productos';
import type { Producto } from '../db/types';
import { formatCOP } from '../db/util';
import { colors, font, radius, shadow, spacing } from '../theme/tokens';

type Props = {
  visible: boolean;
  onClose: () => void;
  onSelect: (producto: Producto) => void;
  /**
   * Modo venta: solo productos con stock, grilla de más vendidos mientras no
   * se escribe y botón + para agregar varios sin cerrar.
   */
  modoVenta?: boolean;
  /** Unidades que ya están en la venta, por código (solo en modo venta). */
  cantidades?: Record<string, number>;
  /**
   * Unidades que retienen otras ventas en espera: se restan del stock que se
   * muestra y del que recibe `onSelect`. Debe ser una referencia estable.
   */
  retenido?: Retenido;
  /** Unidades de compras sin finalizar, para explicar por qué no hay stock. */
  porIngresar?: Retenido;
  /** Si se pasa, ofrece crear un producto con el texto buscado. */
  onCrear?: (texto: string) => void;
};

const SIN_RETENIDO: Retenido = {};

/** Modal de búsqueda por nombre/código para agregar productos sin escanear (granel). */
export default function BuscadorProducto({
  visible,
  onClose,
  onSelect,
  modoVenta = false,
  cantidades = {},
  retenido = SIN_RETENIDO,
  porIngresar = SIN_RETENIDO,
  onCrear,
}: Props) {
  const db = useSQLiteContext();
  const [busqueda, setBusqueda] = useState('');
  // null = todavía no cargó (para no mostrar "sin resultados" de entrada).
  const [productos, setProductos] = useState<Producto[] | null>(null);
  const [destacados, setDestacados] = useState<Producto[] | null>(null);
  // Coincidencias agotadas; solo se buscan si no hay ninguna con stock.
  const [agotados, setAgotados] = useState<Producto[]>([]);
  // Descarta respuestas viejas cuando se escribe rápido.
  const consulta = useRef(0);

  const cargar = useCallback(
    async (q: string) => {
      const id = ++consulta.current;
      const lista = (
        await listarProductos(db, q, { soloConStock: modoVenta })
      )
        .map((p) => conDisponible(p, retenido))
        .filter((p) => !modoVenta || p.stock_actual > 0);
      const sinStock =
        modoVenta && lista.length === 0 ? await listarProductos(db, q) : [];
      if (id !== consulta.current) return;
      setProductos(lista);
      setAgotados(sinStock);
    },
    [db, modoVenta, retenido]
  );

  const cambiarBusqueda = (texto: string) => {
    setBusqueda(texto);
    if (modoVenta && texto.trim() === '') {
      // Vuelve la grilla: se invalida cualquier búsqueda en curso.
      consulta.current++;
      setProductos(null);
      return;
    }
    cargar(texto);
  };

  useEffect(() => {
    if (!visible) return;
    setBusqueda('');
    setProductos(null);
    if (!modoVenta) {
      cargar('');
      return;
    }
    consulta.current++;
    let vigente = true;
    productosDestacados(db, retenido)
      .then((lista) => vigente && setDestacados(lista))
      .catch((e) => {
        console.warn('[destacados] no se pudo cargar la grilla', e);
        if (vigente) setDestacados([]);
      });
    return () => {
      vigente = false;
    };
  }, [visible, modoVenta, db, cargar, retenido]);

  const elegir = (item: Producto) => {
    onSelect(item);
    onClose();
  };

  const agregar = (item: Producto) => (
    <BotonAgregar
      nombre={item.nombre}
      cantidad={cantidades[item.barcode] ?? 0}
      stock={item.stock_actual}
      onPress={() => onSelect(item)}
    />
  );

  const enGrilla = modoVenta && busqueda.trim() === '';
  const unidades = Object.values(cantidades).reduce((a, n) => a + n, 0);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="pageSheet"
    >
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Agregar sin escanear</Text>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Cerrar buscador"
          >
            <Ionicons name="close" size={26} color={colors.textMuted} />
          </Pressable>
        </View>

        <View style={styles.search}>
          <Input
            placeholder="Buscar por nombre o código…"
            value={busqueda}
            // En venta el teclado taparía la grilla: aparece al tocar el campo.
            autoFocus={!modoVenta}
            onChangeText={cambiarBusqueda}
            style={modoVenta && styles.inputConLimpiar}
          />
          {modoVenta && busqueda !== '' && (
            <Pressable
              onPress={() => cambiarBusqueda('')}
              hitSlop={8}
              style={styles.limpiar}
              accessibilityRole="button"
              accessibilityLabel="Limpiar búsqueda"
            >
              <Ionicons
                name="close-circle"
                size={20}
                color={colors.textMuted}
              />
            </Pressable>
          )}
        </View>

        {enGrilla ? (
          <ScrollView
            style={styles.flex1}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.contenido}
          >
            {destacados?.length === 0 && (
              <EmptyState
                icon="search-outline"
                title="Busca un producto"
                subtitle="Acá van a aparecer los más vendidos que tengan stock."
              />
            )}
            {destacados != null && destacados.length > 0 && (
              <>
                <Text style={styles.seccion}>Más vendidos</Text>
                <View style={styles.grilla}>
                  {destacados.map((item) => (
                    <Pressable
                      key={item.barcode}
                      style={({ pressed }) => [
                        styles.tarjeta,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => elegir(item)}
                    >
                      <Text style={styles.tarjetaNombre} numberOfLines={2}>
                        {item.nombre}
                      </Text>
                      <Text style={styles.tarjetaPrecio}>
                        {formatCOP(item.precio)}
                      </Text>
                      <View style={styles.tarjetaPie}>
                        <Text style={[styles.meta, styles.flex1]}>
                          Stock: {item.stock_actual}
                        </Text>
                        {agregar(item)}
                      </View>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
          </ScrollView>
        ) : (
          <FlatList
            style={styles.flex1}
            data={productos ?? []}
            keyExtractor={(p) => p.barcode}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.contenido}
            ListEmptyComponent={
              productos == null ? null : agotados.length > 0 ? (
                <EmptyState
                  icon="cube-outline"
                  title="Sin stock"
                  subtitle={resumenAgotados(agotados, retenido, porIngresar)}
                />
              ) : (
                <EmptyState
                  icon="search-outline"
                  title="Sin resultados"
                  subtitle={
                    onCrear
                      ? 'Prueba con otro nombre o créalo acá abajo.'
                      : 'Prueba con otro nombre o crea el producto desde el catálogo.'
                  }
                />
              )
            }
            // También con resultados: el que falta puede parecerse a los que hay.
            ListFooterComponent={
              onCrear && productos != null && busqueda.trim() !== '' ? (
                <Button
                  label={`Crear «${busqueda.trim()}»`}
                  icon="add-circle-outline"
                  variant="secondary"
                  onPress={() => {
                    onClose();
                    onCrear(busqueda.trim());
                  }}
                />
              ) : null
            }
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                onPress={() => elegir(item)}
              >
                <View style={styles.flex1}>
                  <Text style={styles.nombre}>{item.nombre}</Text>
                  <Text style={styles.meta}>
                    Stock: {item.stock_actual} · {item.barcode}
                  </Text>
                </View>
                <Text style={styles.precio}>{formatCOP(item.precio)}</Text>
                {modoVenta && agregar(item)}
              </Pressable>
            )}
          />
        )}

        {modoVenta && unidades > 0 && (
          <Button
            label={`Ver venta (${unidades})`}
            icon="cart"
            variant="venta"
            onPress={onClose}
            style={styles.verVenta}
          />
        )}
      </View>
    </Modal>
  );
}

/** "Arepa X, Arepa Y (2 en espera) y 3 más". */
function resumenAgotados(
  productos: Producto[],
  retenido: Retenido,
  porIngresar: Retenido
): string {
  const nombres = productos
    .slice(0, 3)
    .map((p) => {
      const n = retenido[p.barcode] ?? 0;
      const llegan = porIngresar[p.barcode] ?? 0;
      const notas = [
        n > 0 ? `${n} en espera` : null,
        llegan > 0 ? `${llegan} en una compra sin finalizar` : null,
      ].filter(Boolean);
      return notas.length > 0 ? `${p.nombre} (${notas.join(', ')})` : p.nombre;
    })
    .join(', ');
  const resto = productos.length - 3;
  return resto > 0 ? `${nombres} y ${resto} más` : nombres;
}

/** Botón + con las unidades ya agregadas; se apaga al llegar al stock. */
function BotonAgregar({
  nombre,
  cantidad,
  stock,
  onPress,
}: {
  nombre: string;
  cantidad: number;
  stock: number;
  onPress: () => void;
}) {
  const tope = cantidad >= stock;
  return (
    <View style={styles.agregar}>
      {cantidad > 0 && <Text style={styles.cantidad}>{cantidad}</Text>}
      <Pressable
        onPress={onPress}
        disabled={tope}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={`Agregar ${nombre} y seguir buscando`}
        accessibilityState={{ disabled: tope }}
        style={({ pressed }) => [
          styles.mas,
          tope && styles.masTope,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons name="add" size={24} color={colors.textInverse} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: spacing.lg },
  flex1: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  title: { fontSize: font.xl, fontWeight: '800', color: colors.text },
  search: { marginBottom: spacing.md, justifyContent: 'center' },
  inputConLimpiar: { paddingRight: 44 },
  limpiar: { position: 'absolute', right: spacing.md },
  contenido: { gap: spacing.sm, paddingBottom: spacing.xl },
  pressed: { opacity: 0.85 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  nombre: { fontSize: font.md, fontWeight: '700', color: colors.text },
  meta: { fontSize: font.xs, color: colors.textMuted, marginTop: 2 },
  precio: { fontSize: font.md, fontWeight: '800', color: colors.text },
  seccion: { fontSize: font.md, fontWeight: '700', color: colors.textMuted },
  grilla: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: spacing.md,
  },
  tarjeta: {
    width: '48.5%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xs,
    ...shadow,
  },
  // Alto fijo de 2 líneas para que las tarjetas de una fila queden parejas.
  tarjetaNombre: {
    fontSize: font.md,
    lineHeight: 20,
    minHeight: 40,
    fontWeight: '700',
    color: colors.text,
  },
  tarjetaPrecio: { fontSize: font.xl, fontWeight: '800', color: colors.venta },
  tarjetaPie: { flexDirection: 'row', alignItems: 'center' },
  agregar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cantidad: { fontSize: font.lg, fontWeight: '800', color: colors.venta },
  mas: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.venta,
  },
  masTope: { opacity: 0.35 },
  verVenta: { marginTop: spacing.sm },
});
