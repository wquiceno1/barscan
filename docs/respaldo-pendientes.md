# Respaldo en Firebase — pendientes

Estado del respaldo (espejo de una vía a Firestore + recuperación ante pérdida
de hardware). Lo **ya funcionando y probado** está en los commits `4361fda` y
`106bd06`. Acá quedan mapeadas las tareas por atacar.

Módulos relevantes: `lib/firebase.ts`, `lib/auth.ts`, `lib/backup.ts`,
`lib/red.ts`, `components/SyncManager.tsx`, `components/RecuperarGate.tsx`,
`app/(tabs)/ajustes.tsx`.

---

## Pruebas pendientes

### 1. Ingreso con huella — retirado (2026-12-25)
Se quitó de la app porque no se usaba (ver #6 en
[PENDIENTES-CAMPO.md](../PENDIENTES-CAMPO.md)).

### 2. Respaldo manual e indicadores (Ajustes → Respaldo)
- [ ] Botón **"Respaldar ahora"** sube pendientes y muestra el toast correcto.
- [ ] "Cambios pendientes" vuelve a 0 y "Último respaldo" se actualiza.
- [ ] Estado se refresca al entrar/salir de la pantalla de Ajustes.

---

## Mejoras / arreglos

### 3. Respaldar cambios de solo configuración (margen general)
**Problema:** la tabla `configuracion` no tiene columna `synced`, así que
cambiar solo el margen general (sin otra actividad de productos/ventas) NO
dispara respaldo por sí solo. Se sube recién junto al próximo cambio de
producto/venta (que sí marca `synced=0`).

**Opciones:**
- Marcar una "bandera de cambios de config" (p. ej. una clave
  `config_dirty` en `configuracion`) que `contarPendientes` tenga en cuenta.
- O subir `configuracion` completa también en un disparo por debounce cuando
  cambie esa tabla, sin depender de `synced`.

Impacto bajo (el margen es re-ingresable y rara vez cambia aislado), pero queda
anotado para cerrar el espejo al 100%.

---

## Notas para más adelante (no urgentes)

- **EAS build / APK:** el proyecto ya quedó configurado para compilar Android
  con `eas.json` (`preview` = APK, `production` = AAB) y el proyecto EAS quedó
  vinculado en `app.json` con `owner` + `extra.eas.projectId`.
- **Variables Firebase en builds remotos:** las credenciales
  `EXPO_PUBLIC_FIREBASE_*` viven en `.env` para desarrollo local, pero para EAS
  deben cargarse en los entornos de Expo (`preview` / `production`) a nivel de
  proyecto o cuenta. No se suben con el repo. Ver `.env.example`.
- **Prueba en campo:** el APK Android se generó e instaló correctamente, y la
  prueba de campo fue satisfactoria. Los ajustes funcionales que salieron de
  esa prueba se atenderán en una iteración posterior.
- **Borrados no se espejan:** el modelo es de una vía e incremental. Los
  productos usan borrado lógico (`activo=0`), que sí se sincroniza. No hay
  borrado físico de transacciones en la app, así que no aplica hoy; si algún
  día se permite borrar, habría que decidir cómo reflejarlo en Firestore.
