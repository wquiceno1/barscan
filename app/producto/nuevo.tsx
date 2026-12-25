import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { RecuadroEscaner } from '../../components/EscanerActivable';
import { Button, Input, Screen } from '../../components/ui';
import {
  getMargenGeneral,
  nextCodigoInterno,
  PREFIJO_INTERNO,
} from '../../db/configuracion';
import {
  crearProducto,
  getProducto,
  productosParecidos,
} from '../../db/productos';
import type { Producto } from '../../db/types';
import {
  formatCOP,
  mismoNombre,
  precioConMargen,
  soloDigitos,
} from '../../db/util';
import { toast } from '../../lib/feedback';
import { entregarProducto } from '../../lib/productoCreado';
import { colors, font, radius, spacing } from '../../theme/tokens';

/**
 * Alta de producto. Parámetros opcionales:
 * - `barcode`: código ya escaneado.
 * - `nombre`: nombre ya escrito en el buscador.
 * - `compra`: id de la compra que la abrió; al guardar, el producto vuelve
 *   agregado a ella.
 * - `conteo=1`: viene de la carga inicial y pide el conteo. En cualquier otro
 *   caso el producto nace con stock 0 y la mercadería entra por una compra: si
 *   se pidiera en los dos lados, se contaría dos veces.
 *
 * El código es opcional: vacío, la app genera uno interno (INT-).
 */
export default function NuevoProductoScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const params = useLocalSearchParams<{
    barcode?: string;
    nombre?: string;
    compra?: string;
    conteo?: string;
  }>();
  const conConteo = params.conteo === '1';

  const [codigo, setCodigo] = useState(params.barcode ?? '');
  const [escaneando, setEscaneando] = useState(false);
  const [nombre, setNombre] = useState(params.nombre ?? '');
  const [parecidos, setParecidos] = useState<Producto[]>([]);
  const [costo, setCosto] = useState('');
  // null = seguir al sugerido; en cuanto se escribe, manda lo escrito.
  const [precioEscrito, setPrecioEscrito] = useState<string | null>(null);
  const [margen, setMargen] = useState('');
  const [masOpciones, setMasOpciones] = useState(false);
  const [stockInicial, setStockInicial] = useState('0');
  const [margenGeneral, setMargenGeneral] = useState<number | null>(null);
  const [guardando, setGuardando] = useState(false);
  // El estado tarda un render: la ref frena el segundo toque de un doble toque.
  const enCurso = useRef(false);

  useEffect(() => {
    getMargenGeneral(db).then(setMargenGeneral);
  }, [db]);

  // Aviso de nombres parecidos mientras se escribe, para no duplicar.
  useEffect(() => {
    if (nombre.trim().length < 3) {
      setParecidos([]);
      return;
    }
    let vigente = true;
    const timer = setTimeout(() => {
      productosParecidos(db, nombre).then((l) => vigente && setParecidos(l));
    }, 300);
    return () => {
      vigente = false;
      clearTimeout(timer);
    };
  }, [db, nombre]);

  const margenPropio =
    margen.trim() === '' ? null : Number(margen.replace(',', '.'));
  const margenUsado = margenPropio ?? margenGeneral;
  const costoNum = costo === '' ? null : Number(costo);
  const sugerido =
    costoNum != null &&
    costoNum > 0 &&
    margenUsado != null &&
    Number.isFinite(margenUsado)
      ? precioConMargen(costoNum, margenUsado)
      : null;
  const precio = precioEscrito ?? (sugerido != null ? String(sugerido) : '');

  const volverALaCompra = (barcode: string, nuevo: boolean) => {
    if (params.compra) entregarProducto({ para: params.compra, barcode, nuevo });
    router.back();
  };

  const avisarExistente = (p: Producto) => {
    Alert.alert(
      'Ese código ya existe',
      p.activo === 1
        ? `Lo tiene "${p.nombre}".`
        : `Lo tiene "${p.nombre}", que está desactivado. Podés reactivarlo desde su ficha.`,
      [
        { text: 'Cerrar', style: 'cancel' },
        params.compra && p.activo === 1
          ? {
              text: 'Agregar a la compra',
              onPress: () => volverALaCompra(p.barcode, false),
            }
          : {
              text: 'Ver producto',
              onPress: () => router.replace(`/producto/${p.barcode}`),
            },
      ]
    );
  };

  // Se avisa al escanear, para no llenar el formulario en vano.
  const onScan = async (code: string) => {
    setEscaneando(false);
    const existente = await getProducto(db, code).catch(() => null);
    if (existente) avisarExistente(existente);
    else setCodigo(code);
  };

  const guardar = async () => {
    const cod = codigo.trim();
    const precioNum = Number(precio);
    if (cod.toUpperCase().startsWith(PREFIJO_INTERNO)) {
      Alert.alert(
        'Código reservado',
        `Los códigos ${PREFIJO_INTERNO} los genera la app. Dejá el campo vacío para que ponga uno.`
      );
      return;
    }
    if (!nombre.trim()) {
      Alert.alert('Falta el nombre', 'Ingresa el nombre del producto.');
      return;
    }
    if (
      margenPropio != null &&
      (!Number.isFinite(margenPropio) || margenPropio < 0)
    ) {
      Alert.alert('Margen inválido', 'Ingresa un porcentaje válido.');
      return;
    }
    if (!(precioNum > 0)) {
      Alert.alert('Falta el precio', 'Ingresa el precio de venta.');
      return;
    }

    if (enCurso.current) return;
    enCurso.current = true;
    setGuardando(true);
    const soltar = () => {
      enCurso.current = false;
      setGuardando(false);
    };

    const crear = async () => {
      try {
        const barcode = cod || (await nextCodigoInterno(db));
        await crearProducto(db, {
          barcode,
          nombre: nombre.trim(),
          sin_codigo: !cod,
          modo_precio: 'margen',
          costo: costoNum,
          margen_pct: margenPropio,
          precio: precioNum,
          stock_inicial: conConteo ? Number(stockInicial) || 0 : 0,
        });
        toast(`Producto guardado: ${nombre.trim()}`);
        volverALaCompra(barcode, true);
      } catch (e) {
        soltar();
        Alert.alert('No se pudo guardar', String(e));
      }
    };

    try {
      const existente = cod ? await getProducto(db, cod) : null;
      if (existente) {
        soltar();
        avisarExistente(existente);
        return;
      }
      // Se consulta de nuevo: el aviso en pantalla puede no haber llegado.
      const repetido = (await productosParecidos(db, nombre)).find((p) =>
        mismoNombre(p.nombre, nombre)
      );
      const avisos = [
        repetido && `Ya existe "${repetido.nombre}".`,
        costoNum != null &&
          costoNum > precioNum &&
          `El costo (${formatCOP(costoNum)}) es mayor que el precio (${formatCOP(precioNum)}).`,
      ].filter(Boolean);
      if (avisos.length === 0) {
        await crear();
        return;
      }
      Alert.alert(
        'Revisá antes de guardar',
        avisos.join('\n'),
        [
          { text: 'Revisar', style: 'cancel', onPress: soltar },
          { text: 'Guardar igual', onPress: crear },
        ],
        { cancelable: false }
      );
    } catch (e) {
      soltar();
      Alert.alert('No se pudo guardar', String(e));
    }
  };

  return (
    <Screen>
      <RecuadroEscaner
        activo={escaneando}
        altura={220}
        hint="Apunta al código de barras"
        onScan={onScan}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.bloque}>
          <Input label="Nombre" value={nombre} onChangeText={setNombre} />
          {parecidos.length > 0 && (
            <Text style={styles.aviso}>
              Ya tenés: {parecidos.slice(0, 3).map((p) => p.nombre).join(', ')}
              {parecidos.length > 3 ? ` y ${parecidos.length - 3} más` : ''}
            </Text>
          )}
        </View>

        <View style={styles.row}>
          <View style={styles.flex1}>
            <Input
              label="Costo (COP)"
              keyboardType="numeric"
              value={costo}
              onChangeText={(t) => setCosto(soloDigitos(t))}
            />
          </View>
          <View style={styles.flex1}>
            <Input
              label="Precio de venta (COP)"
              keyboardType="numeric"
              selectTextOnFocus
              value={precio}
              onChangeText={(t) => setPrecioEscrito(soloDigitos(t))}
              // Vacío al salir del campo = volver al sugerido.
              onBlur={() => setPrecioEscrito((v) => (v === '' ? null : v))}
            />
          </View>
        </View>
        <Text style={styles.ayuda}>
          {sugerido != null
            ? `Sugerido: ${formatCOP(sugerido)} con ${margenUsado}% de margen${
                margenPropio == null ? ' (general)' : ''
              }. Podés redondearlo.`
            : 'Con el costo, te sugiere el precio. Sin costo, sus ventas no cuentan en la utilidad.'}
        </Text>

        <View style={styles.codigoRow}>
          <View style={styles.flex1}>
            <Input
              label="Código de barras (opcional)"
              hint="Vacío, la app le pone uno interno."
              value={codigo}
              onChangeText={setCodigo}
              autoCapitalize="characters"
              autoCorrect={false}
            />
          </View>
          <Pressable
            onPress={() => setEscaneando((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={
              escaneando ? 'Ocultar escáner' : 'Escanear código'
            }
            style={({ pressed }) => [styles.scanBtn, pressed && styles.pressed]}
          >
            <Ionicons
              name={escaneando ? 'close' : 'scan-outline'}
              size={22}
              color={colors.textInverse}
            />
          </Pressable>
        </View>

        {conConteo ? (
          <Input
            label="Conteo inicial"
            hint="Cuántas unidades hay hoy en la tienda."
            keyboardType="numeric"
            selectTextOnFocus
            value={stockInicial}
            onChangeText={(t) => setStockInicial(soloDigitos(t))}
          />
        ) : (
          <View style={styles.nota}>
            <Ionicons name="cube-outline" size={18} color={colors.primary} />
            <Text style={[styles.ayuda, styles.flex1]}>
              {params.compra
                ? 'Al guardar vuelve a la compra ya agregado. La cantidad de la factura se pone ahí.'
                : 'Se crea con stock 0. Las unidades entran al registrar la compra o, si ya estaban en la tienda, con un ajuste.'}
            </Text>
          </View>
        )}

        <View style={styles.bloque}>
          <Pressable
            style={styles.masHead}
            onPress={() => setMasOpciones((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: masOpciones }}
          >
            <Text style={styles.label}>Más opciones</Text>
            <Ionicons
              name={masOpciones ? 'chevron-up' : 'chevron-down'}
              size={20}
              color={colors.textMuted}
            />
          </Pressable>
          {masOpciones && (
            <Input
              label="Margen propio (%)"
              hint={`Vacío usa el general${
                margenGeneral != null ? ` (${margenGeneral}%)` : ''
              }. También se usa para sugerir el precio en cada compra.`}
              keyboardType="numeric"
              value={margen}
              onChangeText={setMargen}
            />
          )}
        </View>

        <Button
          label={
            params.compra ? 'Guardar y agregar a la compra' : 'Guardar producto'
          }
          icon="save"
          variant="venta"
          size="lg"
          loading={guardando}
          onPress={guardar}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.lg },
  flex1: { flex: 1 },
  pressed: { opacity: 0.85 },
  bloque: { gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.md },
  codigoRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  scanBtn: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  aviso: { fontSize: font.sm, fontWeight: '700', color: colors.ajuste },
  ayuda: { fontSize: font.sm, color: colors.textMuted },
  nota: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  label: { fontSize: font.sm, fontWeight: '700', color: colors.text },
  masHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
});
