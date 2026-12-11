# Estado del proyecto

Última actualización: 2026-12-10

Versión actual: **1.0.17**

## Resumen

El backend, el esquema PostgreSQL y el frontend responsive están implementados. El flujo principal fue validado contra PostgreSQL 16; faltan pruebas automatizadas de integración y validación visual en dispositivos reales.

## Completado

- API Express modular con autenticación JWT.
- Registro con nombre, email y teléfono opcional.
- Contraseñas cifradas con bcrypt.
- Esquema PostgreSQL para usuarios, contactos, libros, préstamos, notificaciones e historial.
- Vinculación automática de contactos por teléfono o email.
- Préstamos con estados `pending`, `active`, `returned` y `cancelled`.
- Confirmación obligatoria del receptor vinculado.
- Jitter aleatorio de 80–220 m antes de persistir ubicación.
- Radio público fijo de 300 m en el mapa.
- Historial de préstamos conservado tras la devolución.
- Consulta ISBN mediante OpenLibrary o Google Books.
- Job cron para alertas de vencimiento.
- SPA responsive con login, biblioteca, contactos, préstamos, mapa e historial.
- Cliente frontend conectado a la API.
- Proxy `/api` de Vite para usar el backend desde Codespaces sin URLs localhost en el navegador.
- Tiles OSM France/HOT sin API key para evitar el bloqueo 403 del servidor oficial de OpenStreetMap.
- Círculo de privacidad de 300 m al usar la ubicación del usuario, sin marcador exacto.
- Iconografía coherente en navegación, acciones y estados.
- Eliminación segura de contactos sin préstamos activos.
- Eliminación segura de libros sin préstamos activos.
- Vista de detalle de libros accesible al tocar la tarjeta.
- Perfil accesible desde móvil.
- Resumen de libros recibidos en Inicio con prestador y fecha de devolución.
- Indicador visual de préstamos activos.
- Indicador de préstamos activos en Inicio y navegación inferior.
- Los libros recibidos desaparecen de la biblioteca al registrar su devolución.
- Mensajes privados entre contactos vinculados con indicador de mensajes nuevos.
- Calificación de libros de 1 a 5 en el detalle.
- Estados claros de préstamos enviados y pendientes de aceptación.
- Mensajes y calificaciones validados contra producción.
- Mensajes con inicio de chat, historial y eliminación individual.
- Mapa limitado a los préstamos realizados por el usuario.
- Botón Nuevo mensaje corregido y accesible desde contactos.
- Botón Nuevo mensaje ubicado en Mensajes y acción Eliminar chat con estilo propio.
- Invitaciones compartibles con vinculación automática bidireccional.
- Invitaciones con expiración de 72 horas.
- Ubicación opcional al confirmar préstamos.
- Acciones flotantes específicas por sección móvil.
- Header fijo, menú hamburguesa y footer móvil con tres acciones.
- Estado pendiente visible en Biblioteca con destinatario.
- Menú hamburguesa móvil funcional y nombre único en escritorio.
- Título móvil ubicado dentro del menú con panel desplazable.
- Solicitudes entrantes, rechazo y borrado de notificaciones.
- Logo “L” con estilo propio.
- Sesión preservada ante errores transitorios de sincronización.
- Solicitudes de préstamo iniciadas desde el perfil de un contacto.
- Aprobación y rechazo por el dueño del libro.
- Sincronización automática cada 5 segundos sin recargar la página.
- Actualización del chat abierto y pausa de polling en segundo plano.
- Inicial del usuario visible en el perfil móvil.
- Identificación visible de la versión 1.0.1.
- Normalización segura de fechas de préstamo para evitar valores inválidos.
- Importación desde la agenda móvil mediante Contact Picker.
- Alta móvil con botón flotante y escaneo ISBN mediante cámara.
- Botón flotante visible únicamente después de iniciar sesión.
- Diagnóstico de cámara con fallback y mensajes específicos.
- Documentación técnica en `docs/ARCHITECTURE.md`.
- Flujo integrado validado contra PostgreSQL 16.

## Pendiente / validar

- Levantar PostgreSQL y ejecutar `npm run db:migrate`.
- Probar migración sobre una base existente.
- Automatizar el flujo integrado: registro → contacto → libro → préstamo → aceptación → mapa → devolución.
- Añadir pruebas de integración HTTP y PostgreSQL.
- Probar el frontend en móvil y escritorio.
- Definir despliegue de frontend/backend y variables de producción.
- Implementar invitaciones externas para contactos sin cuenta si se desea conservar ese canal.

## Último trabajo realizado

- Se corrigió el rango de jitter a 80–220 m.
- Se agregó teléfono a usuarios y email a contactos.
- Se implementó vinculación automática por teléfono/email.
- Se impide prestar a contactos sin cuenta vinculada.
- Se agregó cancelación de préstamos pendientes.
- Se creó el frontend SPA en `frontend/`.
- Se movió el esquema a `docs/schema.sql`.
- Se documentó la arquitectura y los contratos principales.
- Se validó el flujo completo contra PostgreSQL 16: vinculación automática, solicitud pendiente, aceptación, jitter dentro de 80–220 m y devolución.
- Se reemplazó el proveedor de tiles bloqueado por OSM France/HOT y se añadió configuración mediante `VITE_MAP_TILE_URL`.
- Se agregó el círculo de 300 m al activar “Usar mi ubicación”.
- Se añadieron iconos visuales a la navegación y acciones principales.
- Se agregó eliminación de contactos protegida por préstamos activos y importación mediante Contact Picker.
- Se agregó eliminación de libros con borrado lógico y protección por préstamos activos.
- Se agregó el alta móvil con cámara y búsqueda ISBN.

## Comandos de validación

```bash
npm test
npm run frontend:build
npm audit --omit=dev
```
