import { Ionicons } from '@expo/vector-icons';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import {
  descartarEnEspera,
  listarEnEspera,
  type OperacionEnEspera,
} from '../db/enEspera';
import { formatCOP } from '../db/util';
import { fechaLarga, hoyStr, sumarDias } from '../lib/fecha';
import { colors, font, radius, shadow, spacing } from '../theme/tokens';

/** Cliente o proveedor o, si no se cargó, los productos: "Helado, Arepa y 3 más". */
function nombre(v: OperacionEnEspera): string {
  if (v.cliente) return v.cliente;
  const resto = v.nombres.length - 2;
  const primeros = v.nombres.slice(0, 2).join(', ');
  return resto > 0 ? `${primeros} y ${resto} más` : primeros;
}

function titulo(v: OperacionEnEspera): string {
  return v.tipo === 'compra' ? `Compra · ${nombre(v)}` : nombre(v);
}

/** Aviso para las que quedaron olvidadas de otro día. */
function avisoVieja(v: OperacionEnEspera): string | null {
  const dia = v.updated_at.slice(0, 10);
  if (dia === hoyStr()) return null;
  return dia === sumarDias(hoyStr(), -1)
    ? 'De ayer, ¿la cerrás?'
    : `Del ${fechaLarga(dia)}, ¿la cerrás?`;
}

/** Resumen de una venta o compra en espera. Sin `onDescartar` no muestra el tacho. */
export function TarjetaEnEspera({
  venta: v,
  onPress,
  onDescartar,
}: {
  venta: OperacionEnEspera;
  onPress: () => void;
  onDescartar?: () => void;
}) {
  const vieja = avisoVieja(v);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Retomar: ${titulo(v)}`}
      style={({ pressed }) => [
        styles.tarjeta,
        vieja != null && styles.tarjetaVieja,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons
        name={v.tipo === 'compra' ? 'cube-outline' : 'time-outline'}
        size={24}
        color={v.tipo === 'compra' ? colors.compra : colors.venta}
      />
      <View style={styles.info}>
        <Text style={styles.titulo} numberOfLines={1}>
          {titulo(v)}
        </Text>
        <Text style={styles.meta}>
          {v.updated_at.slice(11, 16)} · {v.unidades}{' '}
          {v.unidades === 1 ? 'unidad' : 'unidades'} · {formatCOP(v.total)}
        </Text>
        {vieja != null && <Text style={styles.vieja}>{vieja}</Text>}
      </View>
      {onDescartar && (
        <Pressable
          onPress={onDescartar}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Descartar: ${titulo(v)}`}
        >
          <Ionicons name="trash-outline" size={20} color={colors.textMuted} />
        </Pressable>
      )}
    </Pressable>
  );
}

/** Ventas y compras en espera para retomar o descartar. No muestra nada si no hay. */
export default function EnEspera() {
  const db = useSQLiteContext();
  const router = useRouter();
  const [ventas, setVentas] = useState<OperacionEnEspera[]>([]);

  const cargar = useCallback(() => {
    listarEnEspera(db).then(setVentas);
  }, [db]);

  useFocusEffect(cargar);

  const descartar = (v: OperacionEnEspera) => {
    Alert.alert(
      `Descartar ${v.tipo} en espera`,
      `${titulo(v)}\n${v.unidades} unidades · ${formatCOP(v.total)}\n\n${
        v.tipo === 'venta'
          ? 'No se registra ninguna venta y los productos quedan disponibles.'
          : 'Se pierde lo cargado de la factura y no entra nada al stock.'
      }`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Descartar',
          style: 'destructive',
          onPress: async () => {
            await descartarEnEspera(db, v.id);
            cargar();
          },
        },
      ]
    );
  };

  if (ventas.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <Text style={styles.seccion}>En espera ({ventas.length})</Text>
      {ventas.map((v) => (
        <TarjetaEnEspera
          key={v.id}
          venta={v}
          onPress={() =>
            router.push({
              pathname: '/transaccion/[tipo]',
              params: { tipo: v.tipo, espera: v.id },
            })
          }
          onDescartar={() => descartar(v)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm, marginBottom: spacing.lg },
  seccion: {
    fontSize: font.xs,
    fontWeight: '800',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tarjeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
    padding: spacing.md,
    ...shadow,
  },
  tarjetaVieja: { borderColor: colors.danger },
  pressed: { opacity: 0.85 },
  info: { flex: 1, gap: 2 },
  titulo: { fontSize: font.md, fontWeight: '700', color: colors.text },
  meta: { fontSize: font.sm, color: colors.textMuted },
  vieja: { fontSize: font.sm, fontWeight: '700', color: colors.danger },
});
