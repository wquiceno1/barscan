import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  Stack,
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import BuscadorProducto from '../../components/BuscadorProducto';
import ElegirEnEspera from '../../components/ElegirEnEspera';
import { BarraAgregar, RecuadroEscaner } from '../../components/EscanerActivable';
import { Button, Input } from '../../components/ui';
import { getMargenGeneral } from '../../db/configuracion';
import {
  conDisponible,
  descartarEnEspera,
  guardarEnEspera,
  listarEnEspera,
  retomarEnEspera,
  unidadesEnEspera,
  unidadesPorIngresar,
  type Retenido,
  type TipoEnEspera,
  type OperacionEnEspera,
} from '../../db/enEspera';
import { getProducto, reactivarProducto } from '../../db/productos';
import {
  finalizarTransaccion,
  StockInsuficienteError,
} from '../../db/transacciones';
import type { LineaBorrador, Producto, TipoTransaccion } from '../../db/types';
import { formatCOP, newId, precioConMargen } from '../../db/util';
import { toast } from '../../lib/feedback';
import { tomarProducto } from '../../lib/productoCreado';
import { colors, font, radius, shadow, spacing } from '../../theme/tokens';

const TITULOS: Record<TipoTransaccion, string> = {
  venta: 'Nueva venta',
  compra: 'Nueva compra',
  ajuste: 'Ajuste de inventario',
};
const ACCENTO: Record<TipoTransaccion, string> = {
  venta: colors.venta,
  compra: colors.compra,
  ajuste: colors.ajuste,
};

function esTipo(v: string): v is TipoTransaccion {
  return v === 'venta' || v === 'compra' || v === 'ajuste';
}

/** Operación que se está viendo: nueva, o retomada de las que están en espera. */
type Activa = { id: string; tipo: TipoTransaccion; retomada: boolean };

/**
 * Pantalla de operación. Desde una venta o compra se puede pasar a otra
 * ("Atender a otro") sin navegar: se cambia la activa y `key` monta la operación
 * de cero. Así nunca hay dos montadas guardando la misma en espera.
 */
export default function TransaccionScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const params = useLocalSearchParams<{ tipo: string; espera?: string }>();

  const [activa, setActiva] = useState<Activa>(() => ({
    id: params.espera ?? newId(),
    tipo: esTipo(params.tipo) ? params.tipo : 'venta',
    retomada: params.espera != null,
  }));
  // Operaciones que se dejaron desde acá, de la más vieja a la más reciente: al
  // terminar la activa se vuelve a la última que siga en espera.
  const [dejadas, setDejadas] = useState<string[]>([]);

  const irA = (siguiente: Activa) => {
    setDejadas((prev) => [
      ...prev.filter((id) => id !== activa.id && id !== siguiente.id),
      activa.id,
    ]);
    setActiva(siguiente);
  };

  // Nunca lanza: corre con la operación ya registrada, y un error acá se leería como
  // que no se guardó. Si no se puede saber qué quedó en espera, se sale a Inicio.
  const terminar = async () => {
    const enEspera =
      dejadas.length > 0 ? await listarEnEspera(db).catch(() => []) : [];
    const pendientes = dejadas.flatMap(
      (id) => enEspera.find((o) => o.id === id) ?? []
    );
    const anterior = pendientes.pop();
    if (!anterior) {
      router.back();
      return;
    }
    setDejadas(pendientes.map((o) => o.id));
    setActiva({ id: anterior.id, tipo: anterior.tipo, retomada: true });
  };

  return (
    <Operacion
      key={activa.id}
      tipo={activa.tipo}
      operacionId={activa.id}
      retomada={activa.retomada}
      onTerminar={terminar}
      onAtenderOtro={() =>
        irA({ id: newId(), tipo: 'venta', retomada: false })
      }
      onCambiar={(o) => irA({ id: o.id, tipo: o.tipo, retomada: true })}
    />
  );
}

type OperacionProps = {
  tipo: TipoTransaccion;
  operacionId: string;
  retomada: boolean;
  /** Se guardó o se descartó: volver a la anterior o salir. */
  onTerminar: () => Promise<void>;
  onAtenderOtro: () => void;
  onCambiar: (op: OperacionEnEspera) => void;
};

function Operacion({
  tipo,
  operacionId,
  retomada,
  onTerminar,
  onAtenderOtro,
  onCambiar,
}: OperacionProps) {
  const db = useSQLiteContext();
  const router = useRouter();

  const [lineas, setLineas] = useState<LineaBorrador[]>([]);
  const [contraparte, setContraparte] = useState('');
  const [guardando, setGuardando] = useState(false);
  // En una venta nueva se entra directo al buscador, con la grilla de más
  // vendidos; al retomar una en espera se ve primero lo que ya lleva.
  const [buscadorVisible, setBuscadorVisible] = useState(
    tipo === 'venta' && !retomada
  );

  // --- En espera: la venta o compra en curso se guarda sola en cada cambio. ---
  const tipoEspera: TipoEnEspera | null = tipo === 'ajuste' ? null : tipo;
  // Unidades de compras sin finalizar (para explicar por qué no hay stock).
  const [porIngresar, setPorIngresar] = useState<Retenido>({});
  // Unidades retenidas por OTRAS ventas en espera.
  const [retenido, setRetenido] = useState<Retenido>({});
  const [otras, setOtras] = useState<OperacionEnEspera[]>([]);
  const [eligiendo, setEligiendo] = useState(false);
  // Margen para sugerir precios en compra; se carga antes de poder agregar.
  const [margenGeneral, setMargenGeneral] = useState<number | null>(null);
  // Hasta que no carga lo guardado no se agrega ni se guarda nada: el estado
  // inicial vacío borraría la operación que se está retomando.
  const [lista, setLista] = useState(tipoEspera == null);
  // Guardados en orden, para que finalizar espere al último.
  const guardados = useRef<Promise<void>>(Promise.resolve());
  const cerrada = useRef(false);
  const hayProductos = useRef(false);

  useEffect(() => {
    if (tipoEspera == null) return;
    let vigente = true;
    (async () => {
      const [margen, unidades, llegan, todas, previa] = await Promise.all([
        getMargenGeneral(db),
        unidadesEnEspera(db, operacionId),
        unidadesPorIngresar(db),
        listarEnEspera(db),
        retomada ? retomarEnEspera(db, operacionId) : null,
      ]);
      if (!vigente) return;
      setMargenGeneral(margen);
      // En compra el stock se muestra entero: no se aparta nada.
      setRetenido(tipoEspera === 'venta' ? unidades : {});
      setPorIngresar(llegan);
      setOtras(todas.filter((v) => v.id !== operacionId));
      if (previa) {
        setLineas(previa.lineas);
        setContraparte(previa.cliente);
        if (previa.avisos.length > 0) {
          Alert.alert(
            'Cambios desde que quedó en espera',
            previa.avisos.join('\n')
          );
        }
      }
      setLista(true);
    })().catch((e) => {
      if (vigente) Alert.alert(`No se pudo abrir la ${tipoEspera}`, String(e));
    });
    return () => {
      vigente = false;
    };
  }, [db, tipoEspera, operacionId, retomada]);

  useEffect(() => {
    if (tipoEspera == null || !lista) return;
    const habia = hayProductos.current;
    hayProductos.current = lineas.some((l) => l.cantidad > 0);
    // Nada guardado y nada que guardar: se evita una escritura inútil.
    if (!habia && !hayProductos.current && !retomada) return;
    guardados.current = guardados.current
      .then(() => {
        if (cerrada.current) return;
        return guardarEnEspera(db, {
          id: operacionId,
          tipo: tipoEspera,
          cliente: contraparte,
          lineas,
        });
      })
      .catch((e) => console.warn('[en espera] no se pudo guardar', e));
  }, [db, tipoEspera, lista, operacionId, retomada, lineas, contraparte]);

  // Al salir sin finalizar, queda en espera.
  useEffect(
    () => () => {
      if (hayProductos.current && !cerrada.current) {
        toast(tipo === 'compra' ? 'Compra en espera' : 'Venta en espera');
      }
    },
    [tipo]
  );
  // Oculto por defecto: la cámara solo se monta al activarla.
  const [escanerActivo, setEscanerActivo] = useState(false);
  // Confirmación al finalizar una compra si algún costo supera el precio de venta
  // (síntoma típico de invertir cantidad y costo). Guarda las líneas a persistir.
  const [alertaCosto, setAlertaCosto] = useState<{
    lineas: LineaBorrador[];
    costosos: LineaBorrador[];
  } | null>(null);

  // Texto crudo del input de cantidad mientras se escribe (permite vaciar el
  // campo o, en 'ajuste', estados intermedios como "-" sin perderlos). Override
  // efímero del número.
  const [cantTexto, setCantTexto] = useState<Record<string, string>>({});
  // Resaltado temporal del último producto agregado/incrementado.
  const [resaltado, setResaltado] = useState<string | null>(null);
  const resaltarTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resaltar = useCallback((barcode: string) => {
    setResaltado(barcode);
    if (resaltarTimer.current) clearTimeout(resaltarTimer.current);
    resaltarTimer.current = setTimeout(() => setResaltado(null), 2500);
  }, []);

  useEffect(
    () => () => {
      if (resaltarTimer.current) clearTimeout(resaltarTimer.current);
    },
    []
  );

  const total = lineas.reduce(
    (acc, l) => acc + l.cantidad * l.precio_unitario_snapshot,
    0
  );

  // Unidades por código, para el contador del buscador en venta.
  const cantidades = Object.fromEntries(
    lineas.map((l) => [l.barcode, l.cantidad])
  );

  // Agrega/incrementa la línea de un producto (compartido por escaneo y buscador).
  // El `stock_actual` que recibe ya viene descontado de lo que está en espera.
  // `precioVenta` (compra) se usa en lugar del sugerido por margen.
  const agregarProducto = useCallback(
    (prod: Producto, precioVenta?: number) => {
      // En compra se precarga el costo guardado; si el producto aún no tiene
      // costo (caso típico en carga inicial con precio fijo), se parte del
      // precio de venta como referencia editable para no dejar el campo vacío.
      const costoCompra = prod.costo ?? prod.precio;
      const precioUnit =
        tipo === 'venta'
          ? prod.precio
          : tipo === 'compra'
            ? costoCompra
            : 0;
      const costoSnap = tipo === 'compra' ? costoCompra : prod.costo;
      const precioVentaSugerido =
        tipo === 'compra'
          ? (precioVenta ??
            precioConMargen(costoCompra, prod.margen_pct ?? margenGeneral ?? 0))
          : undefined;

      // En venta no se puede agregar más unidades de las que hay en stock.
      if (tipo === 'venta') {
        const enLinea =
          lineas.find((l) => l.barcode === prod.barcode)?.cantidad ?? 0;
        if (enLinea + 1 > prod.stock_actual) {
          const enEspera = retenido[prod.barcode] ?? 0;
          const llegan = porIngresar[prod.barcode] ?? 0;
          toast(
            (prod.stock_actual <= 0
              ? 'Sin stock disponible'
              : `Stock máximo: ${prod.stock_actual}`) +
              (enEspera > 0 ? ` (${enEspera} en espera)` : '') +
              (llegan > 0 ? `. ${llegan} en una compra sin finalizar` : '')
          );
          return;
        }
      }

      resaltar(prod.barcode);

      // El número manda: al escanear se descarta el override de texto.
      setCantTexto((t) => {
        const copia = { ...t };
        delete copia[prod.barcode];
        return copia;
      });

      setLineas((prev) => {
        const idx = prev.findIndex((l) => l.barcode === prod.barcode);
        if (idx >= 0) {
          // Defensa: en venta no exceder el stock disponible.
          if (
            tipo === 'venta' &&
            prev[idx].cantidad + 1 > (prev[idx].stock_actual ?? 0)
          ) {
            return prev;
          }
          const copia = [...prev];
          copia[idx] = { ...copia[idx], cantidad: copia[idx].cantidad + 1 };
          return copia;
        }
        // El producto recién agregado va arriba para no tener que hacer scroll.
        return [
          {
            barcode: prod.barcode,
            nombre: prod.nombre,
            // En ajuste se arranca en 0 (delta a escribir); en venta/compra en 1.
            cantidad: tipo === 'ajuste' ? 0 : 1,
            costo_snapshot: costoSnap,
            precio_unitario_snapshot: precioUnit,
            stock_actual: prod.stock_actual,
            margen_pct_snapshot: prod.margen_pct,
            precio_venta_snapshot: precioVentaSugerido,
          },
          ...prev,
        ];
      });
    },
    [tipo, lineas, resaltar, margenGeneral, retenido, porIngresar]
  );

  // Abre el alta. Desde una compra, el producto vuelve ya agregado.
  const crearProductoNuevo = useCallback(
    (datos: { nombre?: string; barcode?: string }) =>
      router.push({
        pathname: '/producto/nuevo',
        params: tipo === 'compra' ? { ...datos, compra: operacionId } : datos,
      }),
    [router, tipo, operacionId]
  );

  useFocusEffect(
    useCallback(() => {
      if (tipo !== 'compra' || !lista) return;
      const entrega = tomarProducto(operacionId);
      if (!entrega) return;
      getProducto(db, entrega.barcode)
        .then((prod) => {
          if (!prod) return;
          // El precio recién decidido en el alta no se recalcula con el margen:
          // perdería el redondeo.
          agregarProducto(prod, entrega.nuevo ? prod.precio : undefined);
        })
        .catch((e) => Alert.alert('No se pudo agregar', String(e)));
    }, [db, tipo, lista, operacionId, agregarProducto])
  );

  const agregarPorCodigo = useCallback(
    async (code: string) => {
      const encontrado = await getProducto(db, code);
      const prod = encontrado && conDisponible(encontrado, retenido);
      if (!prod) {
        Alert.alert(
          'Producto no encontrado',
          `El código ${code} no está en el catálogo.`,
          [
            { text: 'Cancelar', style: 'cancel' },
            {
              text: 'Crear producto',
              onPress: () => crearProductoNuevo({ barcode: code }),
            },
          ]
        );
        return;
      }
      if (prod.activo === 0) {
        Alert.alert(
          'Producto inactivo',
          `${prod.nombre} está desactivado y oculto del catálogo. ¿Querés reactivarlo?`,
          [
            { text: 'Cancelar', style: 'cancel' },
            {
              text: 'Reactivar',
              onPress: async () => {
                await reactivarProducto(db, prod.barcode);
                agregarProducto({ ...prod, activo: 1 });
              },
            },
          ]
        );
        return;
      }
      agregarProducto(prod);
    },
    [db, crearProductoNuevo, agregarProducto, retenido]
  );

  const cambiarCantidad = (barcode: string, delta: number) => {
    limpiarTexto(barcode);
    setLineas((prev) =>
      prev
        .map((l) => {
          if (l.barcode !== barcode) return l;
          let cantidad = l.cantidad + delta;
          // En venta, la cantidad no puede superar el stock disponible.
          if (tipo === 'venta' && cantidad > (l.stock_actual ?? 0)) {
            cantidad = l.stock_actual ?? 0;
          }
          return { ...l, cantidad };
        })
        .filter((l) => l.cantidad !== 0)
    );
  };

  // Compra y venta: edición directa de la cantidad, para no tener que pulsar +
  // muchas veces al ingresar grandes cantidades. Se guarda el texto crudo
  // mientras se escribe (permite vaciar el campo) y el número se recupera al
  // salir del foco. En venta rige el mismo tope de stock que en el botón +:
  // si se escribe de más, se lleva al máximo disponible y se avisa.
  const editarCantidad = (barcode: string, texto: string) => {
    const limpio = texto.replace(/[^\d]/g, '');
    let n = limpio === '' ? 0 : parseInt(limpio, 10) || 0;
    const stock = lineas.find((l) => l.barcode === barcode)?.stock_actual ?? 0;
    const excede = tipo === 'venta' && n > stock;
    if (excede) {
      n = stock;
      toast(`Stock máximo: ${stock}`);
    }
    setCantTexto((t) => ({ ...t, [barcode]: excede ? String(n) : limpio }));
    setLineas((prev) =>
      prev.map((l) => (l.barcode === barcode ? { ...l, cantidad: n } : l))
    );
  };

  const limpiarTexto = (barcode: string) =>
    setCantTexto((t) => {
      const copia = { ...t };
      delete copia[barcode];
      return copia;
    });

  // Ajuste: −/+ no eliminan la línea al llegar a 0 (0 es un delta válido en
  // construcción; la línea se quita solo con la papelera o al finalizar).
  const cambiarCantidadAjuste = (barcode: string, delta: number) => {
    limpiarTexto(barcode);
    setLineas((prev) =>
      prev.map((l) =>
        l.barcode === barcode ? { ...l, cantidad: l.cantidad + delta } : l
      )
    );
  };

  // Ajuste: edición directa del delta, admitiendo un signo negativo inicial.
  const cambiarCantidadTexto = (barcode: string, texto: string) => {
    let limpio = texto.replace(/[^\d-]/g, '');
    const negativo = limpio.startsWith('-');
    limpio = limpio.replace(/-/g, '');
    if (negativo) limpio = '-' + limpio;
    setCantTexto((t) => ({ ...t, [barcode]: limpio }));
    const n = limpio === '' || limpio === '-' ? 0 : parseInt(limpio, 10) || 0;
    setLineas((prev) =>
      prev.map((l) => (l.barcode === barcode ? { ...l, cantidad: n } : l))
    );
  };

  // Ajuste: invierte el signo (vía garantizada para negativos en Android).
  const invertirSigno = (barcode: string) => {
    limpiarTexto(barcode);
    setLineas((prev) =>
      prev.map((l) =>
        l.barcode === barcode ? { ...l, cantidad: -l.cantidad } : l
      )
    );
  };

  const quitarLinea = (barcode: string) => {
    limpiarTexto(barcode);
    setLineas((prev) => prev.filter((l) => l.barcode !== barcode));
  };

  // En compras: editar el costo unitario que cobró el proveedor. El precio de
  // venta sugerido se recalcula en vivo con el margen del producto (o el
  // general si no tiene uno propio).
  const cambiarCosto = (barcode: string, texto: string) => {
    const n = Number(texto.replace(/[^\d]/g, '')) || 0;
    setLineas((prev) =>
      prev.map((l) =>
        l.barcode === barcode
          ? {
              ...l,
              precio_unitario_snapshot: n,
              costo_snapshot: n,
              precio_venta_snapshot: precioConMargen(
                n,
                l.margen_pct_snapshot ?? margenGeneral ?? 0
              ),
            }
          : l
      )
    );
  };

  // En compras: redondear/ajustar a mano el precio de venta sugerido.
  const cambiarPrecioVenta = (barcode: string, texto: string) => {
    const n = Number(texto.replace(/[^\d]/g, '')) || 0;
    setLineas((prev) =>
      prev.map((l) =>
        l.barcode === barcode ? { ...l, precio_venta_snapshot: n } : l
      )
    );
  };

  // Persiste la transacción. Se llama tras pasar las validaciones (o tras
  // confirmar el aviso de costo).
  const guardar = async (lineasValidas: LineaBorrador[]) => {
    setGuardando(true);
    // Desde acá no se guarda más en espera, y se espera al guardado en curso:
    // uno tardío volvería a dejar en espera algo ya registrado.
    cerrada.current = true;
    await guardados.current;
    try {
      await finalizarTransaccion(db, {
        tipo,
        cliente_proveedor: contraparte.trim() || null,
        motivo: tipo === 'ajuste' ? contraparte.trim() || null : null,
        lineas: lineasValidas,
        enEsperaId: tipoEspera == null ? null : operacionId,
      });
      toast(TITULOS[tipo] + ' guardada');
      await onTerminar();
    } catch (e) {
      cerrada.current = false;
      setGuardando(false);
      if (e instanceof StockInsuficienteError) {
        Alert.alert('Stock insuficiente', e.message);
      } else {
        Alert.alert('Error', String(e));
      }
    }
  };

  // Deja esta operación en espera y pasa a otra. Se espera al último guardado para
  // que la siguiente ya vea estas unidades como retenidas.
  const dejarEnEspera = async (seguir: () => void) => {
    setEligiendo(false);
    await guardados.current;
    seguir();
  };

  const descartar = () => {
    Alert.alert(
      `Descartar ${tipo}`,
      tipo === 'compra'
        ? 'Se pierde lo cargado de la factura y no entra nada al stock.'
        : 'No se registra ninguna venta y los productos quedan disponibles.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Descartar',
          style: 'destructive',
          onPress: async () => {
            cerrada.current = true;
            await guardados.current;
            try {
              await descartarEnEspera(db, operacionId);
              await onTerminar();
            } catch (e) {
              cerrada.current = false;
              Alert.alert('Error', String(e));
            }
          },
        },
      ]
    );
  };

  const conProductos = lineas.some((l) => l.cantidad > 0);

  const finalizar = () => {
    // En ajuste se ignoran las líneas con delta 0; en venta/compra se descartan
    // las de cantidad 0 (p. ej. si se vació el campo editable de cantidad).
    const lineasValidas =
      tipo === 'ajuste'
        ? lineas.filter((l) => l.cantidad !== 0)
        : lineas.filter((l) => l.cantidad > 0);
    if (lineasValidas.length === 0) {
      Alert.alert(
        'Sin cambios',
        tipo === 'ajuste'
          ? 'No hay ajustes que guardar.'
          : 'Agrega al menos un producto.'
      );
      return;
    }
    if (tipo === 'compra') {
      const sinPrecio = lineasValidas.find(
        (l) => !l.precio_venta_snapshot || l.precio_venta_snapshot <= 0
      );
      if (sinPrecio) {
        Alert.alert(
          'Precio inválido',
          `"${sinPrecio.nombre}" no tiene un precio de venta válido. Revisá el campo "Precio sugerido" antes de finalizar.`
        );
        return;
      }
      // Aviso: costo por unidad mayor que el precio de venta (probable error de
      // tipeo, como invertir cantidad y costo). Se confirma antes de guardar.
      const costosos = lineasValidas.filter(
        (l) =>
          l.precio_venta_snapshot != null &&
          l.precio_venta_snapshot > 0 &&
          l.precio_unitario_snapshot > l.precio_venta_snapshot
      );
      if (costosos.length > 0) {
        setAlertaCosto({ lineas: lineasValidas, costosos });
        return;
      }
    }
    guardar(lineasValidas);
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior="padding">
      <Stack.Screen options={{ title: TITULOS[tipo] }} />

      <RecuadroEscaner
        activo={escanerActivo}
        altura={220}
        hint="Apunta al código de barras"
        onScan={agregarPorCodigo}
        paused={guardando || buscadorVisible || !lista}
      />

      <BarraAgregar
        onBuscar={() => setBuscadorVisible(true)}
        escanerActivo={escanerActivo}
        onToggleEscaner={() => setEscanerActivo((v) => !v)}
      />

      {tipoEspera != null && (conProductos || otras.length > 0) && (
        <View style={styles.barraEspera}>
          {conProductos && (
            <Pressable
              onPress={() => dejarEnEspera(onAtenderOtro)}
              disabled={guardando}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.esperaBtn,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="person-add" size={16} color={colors.primary} />
              <Text style={styles.esperaBtnText}>
                {tipo === 'compra' ? 'Atender cliente' : 'Atender a otro'}
              </Text>
            </Pressable>
          )}
          {otras.length > 0 && (
            <Pressable
              // Con una sola en espera no hay nada que elegir: se pasa directo.
              onPress={() =>
                otras.length === 1
                  ? dejarEnEspera(() => onCambiar(otras[0]))
                  : setEligiendo(true)
              }
              disabled={guardando}
              accessibilityRole="button"
              accessibilityLabel={`${otras.length} en espera, cambiar`}
              style={({ pressed }) => [
                styles.esperaBtn,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="time-outline" size={16} color={colors.primary} />
              <Text style={styles.esperaBtnText}>
                {otras.length} en espera
              </Text>
            </Pressable>
          )}
          {conProductos && (
            <Pressable
              onPress={descartar}
              disabled={guardando}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Descartar esta ${tipo}`}
              style={styles.descartarBtn}
            >
              <Ionicons
                name="trash-outline"
                size={20}
                color={colors.textMuted}
              />
            </Pressable>
          )}
        </View>
      )}

      <ElegirEnEspera
        visible={eligiendo}
        ventas={otras}
        onClose={() => setEligiendo(false)}
        onElegir={(o) => dejarEnEspera(() => onCambiar(o))}
      />

      <BuscadorProducto
        visible={buscadorVisible && lista}
        onClose={() => setBuscadorVisible(false)}
        onSelect={agregarProducto}
        modoVenta={tipo === 'venta'}
        cantidades={cantidades}
        retenido={retenido}
        porIngresar={porIngresar}
        onCrear={
          tipo === 'compra'
            ? (texto) =>
                // Un número largo es un código, no un nombre.
                crearProductoNuevo(
                  /^\d{6,}$/.test(texto) ? { barcode: texto } : { nombre: texto }
                )
            : undefined
        }
      />

      <FlatList
        style={styles.lista}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
        data={lineas}
        keyExtractor={(l) => l.barcode}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons
              name="barcode-outline"
              size={40}
              color={colors.textMuted}
            />
            <Text style={styles.emptyText}>
              Busca un producto o activa el escáner para agregarlo.
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          if (tipo === 'ajuste') {
            const stockActual = item.stock_actual ?? 0;
            const resultante = stockActual + item.cantidad;
            const display =
              cantTexto[item.barcode] !== undefined
                ? cantTexto[item.barcode]
                : String(item.cantidad);
            return (
              <View
                style={[
                  styles.linea,
                  item.barcode === resaltado && styles.lineaResaltada,
                ]}
              >
                <View style={styles.lineaHeader}>
                  <Text style={[styles.lineaNombre, styles.flex1]}>
                    {item.nombre}
                  </Text>
                  <Pressable onPress={() => quitarLinea(item.barcode)} hitSlop={8}>
                    <Ionicons
                      name="trash-outline"
                      size={20}
                      color={colors.textMuted}
                    />
                  </Pressable>
                </View>
                <Text style={styles.stockActual}>
                  Stock actual: <Text style={styles.stockActualNum}>{stockActual}</Text>
                </Text>
                <View style={styles.ajusteControls}>
                  <Pressable
                    style={styles.qtyBtn}
                    onPress={() => cambiarCantidadAjuste(item.barcode, -1)}
                  >
                    <Ionicons name="remove" size={18} color={colors.text} />
                  </Pressable>
                  <TextInput
                    style={styles.ajusteInput}
                    keyboardType="numeric"
                    selectTextOnFocus
                    value={display}
                    onChangeText={(t) => cambiarCantidadTexto(item.barcode, t)}
                    placeholder="0"
                    placeholderTextColor={colors.textMuted}
                  />
                  <Pressable
                    style={styles.qtyBtn}
                    onPress={() => cambiarCantidadAjuste(item.barcode, 1)}
                  >
                    <Ionicons name="add" size={18} color={colors.text} />
                  </Pressable>
                  <Pressable
                    style={styles.signBtn}
                    onPress={() => invertirSigno(item.barcode)}
                  >
                    <Text style={styles.signBtnText}>±</Text>
                  </Pressable>
                </View>
                <Text
                  style={[
                    styles.resultante,
                    resultante < 0 && styles.resultanteWarn,
                  ]}
                >
                  Stock resultante:{' '}
                  <Text
                    style={[
                      styles.resultanteNum,
                      resultante < 0 && styles.resultanteWarn,
                    ]}
                  >
                    {resultante}
                  </Text>
                </Text>
              </View>
            );
          }
          const topeVenta =
            tipo === 'venta' && item.cantidad >= (item.stock_actual ?? 0);
          return (
          <View
            style={[
              styles.linea,
              item.barcode === resaltado && styles.lineaResaltada,
            ]}
          >
            <Text style={styles.lineaNombre}>{item.nombre}</Text>
            {tipo === 'venta' && (
              <Text
                style={[styles.stockHint, topeVenta && styles.stockHintWarn]}
              >
                Stock disponible: {item.stock_actual ?? 0}
              </Text>
            )}
            <View style={styles.lineaMain}>
              <View style={styles.col}>
                <Text style={styles.colLabel}>
                  {tipo === 'compra' ? 'Costo c/u' : 'Precio c/u'}
                </Text>
                {tipo === 'compra' ? (
                  <>
                    <TextInput
                      style={styles.costoInput}
                      keyboardType="numeric"
                      selectTextOnFocus
                      value={
                        item.precio_unitario_snapshot
                          ? String(item.precio_unitario_snapshot)
                          : ''
                      }
                      onChangeText={(texto) => cambiarCosto(item.barcode, texto)}
                      placeholder="0"
                      placeholderTextColor={colors.textMuted}
                    />
                    <Text style={styles.refVentaLabel}>Precio sugerido</Text>
                    <TextInput
                      style={styles.precioVentaInput}
                      keyboardType="numeric"
                      selectTextOnFocus
                      value={
                        item.precio_venta_snapshot
                          ? String(item.precio_venta_snapshot)
                          : ''
                      }
                      onChangeText={(texto) =>
                        cambiarPrecioVenta(item.barcode, texto)
                      }
                      placeholder="0"
                      placeholderTextColor={colors.textMuted}
                    />
                  </>
                ) : (
                  <Text style={styles.colValue}>
                    {formatCOP(item.precio_unitario_snapshot)}
                  </Text>
                )}
              </View>

              <View style={styles.col}>
                <Text style={styles.colLabel}>Cantidad</Text>
                <View style={styles.qtyControls}>
                  <Pressable
                    style={styles.qtyBtn}
                    onPress={() => cambiarCantidad(item.barcode, -1)}
                  >
                    <Ionicons name="remove" size={18} color={colors.text} />
                  </Pressable>
                  <TextInput
                    style={styles.qtyInput}
                    keyboardType="numeric"
                    selectTextOnFocus
                    value={
                      cantTexto[item.barcode] !== undefined
                        ? cantTexto[item.barcode]
                        : String(item.cantidad)
                    }
                    onChangeText={(t) => editarCantidad(item.barcode, t)}
                    onBlur={() => limpiarTexto(item.barcode)}
                    placeholder="0"
                    placeholderTextColor={colors.textMuted}
                  />
                  <Pressable
                    style={[styles.qtyBtn, topeVenta && styles.qtyBtnOff]}
                    disabled={topeVenta}
                    onPress={() => cambiarCantidad(item.barcode, 1)}
                  >
                    <Ionicons
                      name="add"
                      size={18}
                      color={topeVenta ? colors.textMuted : colors.text}
                    />
                  </Pressable>
                </View>
              </View>

              <View style={[styles.col, styles.colRight]}>
                <Text style={styles.colLabel}>Total</Text>
                <Text style={styles.subtotal}>
                  {formatCOP(item.cantidad * item.precio_unitario_snapshot)}
                </Text>
              </View>
            </View>
          </View>
          );
        }}
      />

      <View style={styles.footer}>
        <Input
          placeholder={
            tipo === 'venta'
              ? 'Cliente (opcional)'
              : tipo === 'compra'
                ? 'Proveedor (opcional)'
                : 'Motivo del ajuste (opcional)'
          }
          value={contraparte}
          onChangeText={setContraparte}
        />
        {tipo !== 'ajuste' && (
          <View style={styles.totalRow}>
            <Text style={styles.totalLabel}>Total</Text>
            <Text style={[styles.totalValue, { color: ACCENTO[tipo] }]}>
              {formatCOP(total)}
            </Text>
          </View>
        )}
        <Button
          label="Finalizar"
          icon="checkmark-circle"
          variant={tipo}
          size="lg"
          loading={guardando}
          onPress={finalizar}
        />
      </View>

      <Modal
        visible={alertaCosto != null}
        transparent
        animationType="fade"
        onRequestClose={() => setAlertaCosto(null)}
      >
        <View style={styles.alertaOverlay}>
          <View style={styles.alertaCard}>
            <Text style={styles.alertaTitulo}>⚠ Revisá el costo</Text>
            <Text style={styles.alertaCuerpo}>
              {alertaCosto?.costosos.length === 1
                ? 'En este producto el costo por unidad es mayor que el precio de venta:'
                : 'En estos productos el costo por unidad es mayor que el precio de venta:'}
            </Text>
            {alertaCosto?.costosos.map((l) => (
              <Text key={l.barcode} style={styles.alertaItem}>
                • {l.nombre}: costo {formatCOP(l.precio_unitario_snapshot)} {'>'} venta{' '}
                {formatCOP(l.precio_venta_snapshot ?? 0)}
              </Text>
            ))}
            <Text style={styles.alertaCuerpo}>
              ¿Seguro que querés guardar así? Revisá que no hayas invertido la
              cantidad y el costo.
            </Text>
            <View style={styles.alertaBotones}>
              <Pressable
                style={({ pressed }) => [styles.alertaBtn, pressed && styles.pressed]}
                onPress={() => setAlertaCosto(null)}
              >
                <Text style={styles.alertaBtnRevisar}>Revisar</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.alertaBtn,
                  styles.alertaBtnGuardar,
                  pressed && styles.pressed,
                ]}
                onPress={() => {
                  if (!alertaCosto) return;
                  const ls = alertaCosto.lineas;
                  setAlertaCosto(null);
                  guardar(ls);
                }}
              >
                <Text style={styles.alertaBtnGuardarText}>
                  Guardar de todos modos
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  pressed: { opacity: 0.85 },
  barraEspera: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  esperaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  esperaBtnText: { fontSize: font.sm, fontWeight: '700', color: colors.primary },
  descartarBtn: { marginLeft: 'auto', padding: spacing.xs },
  lista: { flex: 1 },
  empty: { alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm },
  emptyText: { color: colors.textMuted, fontSize: font.md },
  linea: {
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    // Borde transparente reservado para que el resaltado no desplace el layout.
    borderWidth: 2,
    borderColor: 'transparent',
    ...shadow,
  },
  lineaResaltada: {
    borderColor: colors.primary,
    backgroundColor: colors.primary + '14',
  },
  lineaNombre: { fontSize: font.md, fontWeight: '700', color: colors.text },
  stockHint: { fontSize: font.xs, color: colors.textMuted, marginTop: 2 },
  stockHintWarn: { color: colors.danger, fontWeight: '700' },
  qtyBtnOff: { opacity: 0.4 },
  flex1: { flex: 1 },
  lineaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  stockActual: { fontSize: font.sm, color: colors.textMuted },
  stockActualNum: { color: colors.text, fontWeight: '700' },
  ajusteControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  ajusteInput: {
    flex: 1,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    fontSize: font.lg,
    fontWeight: '700',
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
  },
  signBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signBtnText: { fontSize: font.lg, fontWeight: '800', color: colors.text },
  resultante: { fontSize: font.sm, color: colors.textMuted },
  resultanteNum: { color: colors.text, fontWeight: '800' },
  resultanteWarn: { color: colors.danger },
  lineaMain: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  col: { gap: spacing.xs },
  colRight: { alignItems: 'flex-end' },
  colLabel: { fontSize: font.xs, color: colors.textMuted, fontWeight: '600' },
  colValue: { fontSize: font.md, fontWeight: '700', color: colors.text },
  qtyControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  costoInput: {
    width: 100,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    fontSize: font.md,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
  },
  refVentaLabel: {
    fontSize: font.xs,
    color: colors.textMuted,
    marginTop: 6,
  },
  precioVentaInput: {
    width: 100,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    fontSize: font.md,
    color: colors.venta,
    fontWeight: '700',
    backgroundColor: colors.surfaceAlt,
  },
  qtyBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyInput: {
    minWidth: 56,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    fontSize: font.lg,
    fontWeight: '700',
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
  },
  subtotal: {
    minWidth: 84,
    textAlign: 'right',
    fontSize: font.md,
    fontWeight: '800',
    color: colors.text,
  },
  footer: {
    padding: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  totalLabel: { fontSize: font.md, color: colors.textMuted, fontWeight: '600' },
  totalValue: { fontSize: font.xxl, fontWeight: '800' },
  alertaOverlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  alertaCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  alertaTitulo: { fontSize: font.lg, fontWeight: '800', color: colors.danger },
  alertaCuerpo: { fontSize: font.md, color: colors.text },
  alertaItem: { fontSize: font.md, fontWeight: '800', color: colors.danger },
  alertaBotones: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  alertaBtn: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
  },
  alertaBtnRevisar: { fontSize: font.md, fontWeight: '800', color: colors.primary },
  alertaBtnGuardar: { backgroundColor: colors.danger },
  alertaBtnGuardarText: {
    fontSize: font.md,
    fontWeight: '800',
    color: colors.textInverse,
  },
});
