import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { VentaEnEspera } from '../db/enEspera';
import { colors, font, radius, spacing } from '../theme/tokens';
import { TarjetaEnEspera } from './VentasEnEspera';

type Props = {
  visible: boolean;
  ventas: VentaEnEspera[];
  onClose: () => void;
  onElegir: (id: string) => void;
};

/** Hoja para pasar a otra venta en espera sin salir de la pantalla de venta. */
export default function ElegirEnEspera({
  visible,
  ventas,
  onClose,
  onElegir,
}: Props) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable style={styles.fondo} onPress={onClose}>
        {/* Captura los toques dentro de la hoja para que no la cierren. */}
        <Pressable style={styles.hoja}>
          <View style={styles.head}>
            <Text style={styles.titulo}>Ventas en espera</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Cerrar"
            >
              <Ionicons name="close" size={26} color={colors.textMuted} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.lista}>
            {ventas.map((v) => (
              <TarjetaEnEspera
                key={v.id}
                venta={v}
                onPress={() => onElegir(v.id)}
              />
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fondo: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.overlay,
  },
  hoja: {
    maxHeight: '70%',
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titulo: { fontSize: font.lg, fontWeight: '800', color: colors.text },
  lista: { gap: spacing.sm },
});
