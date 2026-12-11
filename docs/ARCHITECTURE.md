# Arquitectura de Lend me a book

## Contexto

Lend me a book es una SPA responsive para administrar una biblioteca personal, préstamos entre lectores y ubicaciones aproximadas. El sistema evita solicitudes de amistad: cada usuario administra una agenda propia y los contactos se vinculan automáticamente si su teléfono o email coincide con otro usuario registrado.

## Componentes

- `server.js`: arranque HTTP, job cron y apagado controlado.
- `src/app.js`: configuración Express, seguridad, CORS y rutas.
- `src/config`: variables validadas y pool PostgreSQL.
- `src/controllers`: casos de uso HTTP.
- `src/routes`: contratos REST.
- `src/middleware`: JWT y errores centralizados.
- `src/services`: consulta ISBN y privacidad geográfica.
- `src/jobs`: alertas diarias de vencimiento.
- `frontend`: SPA vanilla/Vite, cliente API y mapa Leaflet.
- `docs/schema.sql`: esquema PostgreSQL inicial e idempotente.

## Modelo de datos

- `users`: cuenta autenticada.
- `contacts`: agenda privada de cada usuario. `linked_user_id` identifica al receptor registrado.
- `books`: libro propio o recibido. Solo los libros propios pueden prestarse.
- `loans`: historial de préstamos, incluidos pendientes, activos, devueltos y cancelados.
- `notifications`: alertas internas por usuario.
- `history`: registro de movimientos creado junto con los cambios relevantes.
- `messages`: mensajes privados entre usuarios vinculados.
- `book_ratings`: calificación única por usuario y libro.
- `invitations`: enlaces de invitación de un solo uso con expiración.
- `/api/sync`: estado consolidado para actualización periódica del cliente.

Los préstamos mantienen una fila histórica; una devolución cambia el estado a `returned`, libera el libro y conserva el préstamo.

Los libros pueden eliminarse de la biblioteca mediante borrado lógico. La eliminación se bloquea durante préstamos pendientes o activos y conserva el historial.

Los mensajes solo pueden enviarse entre usuarios vinculados por un contacto. El receptor puede marcarlos como leídos y el frontend muestra indicadores de mensajes nuevos.

Cada usuario puede eliminar su vista de una conversación sin borrar los mensajes del otro participante.

Cada usuario puede calificar de 1 a 5 cada libro visible en su biblioteca. El sistema conserva una calificación por usuario y libro y calcula el promedio público.

El mapa muestra únicamente préstamos activos creados por el usuario autenticado. Los libros recibidos no aparecen como ubicaciones propias.

Una solicitud iniciada desde un contacto conserva al dueño como prestador y al solicitante como receptor. El dueño puede aprobar o rechazar; al aprobar, el préstamo pasa a activo y el libro aparece en la biblioteca del solicitante.

Una invitación genera un token aleatorio válido por 72 horas. Al registrarse o iniciar sesión con ese token, el backend crea contactos mutuos dentro de una transacción y marca la invitación como aceptada. El enlace no puede reutilizarse.

El frontend consulta `/api/sync` cada cinco segundos mientras la aplicación está visible. Las acciones modifican el estado inmediatamente mediante una sincronización posterior. Cuando la pestaña pasa a segundo plano, el polling se pausa y se reanuda al volver.

Los contactos solo pueden eliminarse cuando no tienen préstamos pendientes o activos. La eliminación es lógica: el registro se conserva para mantener las referencias históricas y puede reactivarse al volver a agregarse.

## Flujo de préstamo

1. El prestador elige un libro disponible y un contacto vinculado.
2. Se crea un préstamo `pending`; el libro sigue disponible hasta la aceptación.
3. El receptor autenticado confirma el préstamo.
4. Si pidió GPS, el navegador envía coordenadas exactas solo durante la solicitud; el backend genera jitter de 80–220 m y guarda la posición aproximada.
5. El préstamo pasa a `active`; el frontend muestra únicamente un círculo de 300 m.
6. El prestador o receptor registra la devolución.
7. El libro vuelve a `available` y el préstamo queda en `returned`.

## Seguridad y privacidad

- Contraseñas cifradas con bcrypt.
- JWT firmado con secreto configurable.
- Todos los recursos requieren autenticación y filtran por usuario.
- El frontend nunca recibe coordenadas exactas desde el servidor.
- El servidor nunca persiste las coordenadas exactas recibidas.
- La respuesta del mapa contiene solo la ubicación aproximada y el radio público.
- Helmet, límites JSON y CORS configurable.

## Mapa

Leaflet utiliza OSM France/HOT como proveedor de tiles por defecto. La URL es configurable mediante `VITE_MAP_TILE_URL`. El frontend nunca dibuja un marcador exacto; solamente representa círculos de 300 m sobre las coordenadas aproximadas entregadas por la API.

## Contratos principales

| Método | Ruta | Descripción |
| --- | --- | --- |
| POST | `/api/auth/register` | Crear cuenta |
| POST | `/api/auth/login` | Obtener token |
| GET | `/api/books` | Biblioteca del usuario |
| POST | `/api/books` | Crear libro |
| GET | `/api/books/isbn/:isbn` | Consultar ISBN |
| GET | `/api/contacts` | Agenda del usuario |
| POST | `/api/contacts` | Crear/vincular contacto |
| POST | `/api/loans` | Crear solicitud |
| POST | `/api/loans/:id/accept` | Confirmar recepción |
| POST | `/api/loans/:id/cancel` | Cancelar solicitud pendiente |
| POST | `/api/loans/:id/return` | Registrar devolución |
| GET | `/api/loans/map` | Ubicaciones aproximadas |

## Ejecutar

```bash
cp .env.example .env
npm install
npm run db:migrate
npm run dev

npm --prefix frontend install
npm run frontend:dev
```
