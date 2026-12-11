# Lend me a book

API REST para la biblioteca compartida inspirada en el mockup interactivo incluido en el repositorio. Gestiona usuarios, libros, contactos, préstamos, confirmaciones, ubicación aproximada y recordatorios.

## Funcionalidades

- Registro/login con JWT y contraseñas cifradas con bcrypt.
- Biblioteca propia y libros recibidos en préstamo.
- Alta manual o consulta de ISBN mediante OpenLibrary o Google Books.
- Eliminación segura de libros con conservación del historial.
- Mensajes privados entre contactos vinculados.
- Invitaciones por enlace con vinculación automática bidireccional.
- Solicitudes de préstamo desde el perfil de un contacto.
- Invitaciones válidas por 72 horas.
- Ubicación opcional al confirmar préstamos.
- Navegación móvil con header fijo, menú hamburguesa y footer compacto.
- Sincronización automática de mensajes, préstamos y devoluciones.
- Inicio de chats, historial y eliminación individual de conversaciones.
- Calificación de libros de 1 a 5.
- Alta móvil con botón flotante y escaneo de ISBN mediante cámara.
- Agenda personal, favoritos e integración opcional con usuarios vinculados.
- Importación manual o desde la agenda móvil mediante Contact Picker.
- Eliminación segura y reversible de contactos sin préstamos activos.
- Solicitud de préstamo pendiente hasta la aceptación del receptor.
- Confirmación GPS con desplazamiento aleatorio dentro de un radio de 300 m.
- Mapa con ubicaciones privadas, devoluciones e historial.
- Notificaciones internas y job cron diario para vencimientos.
- Validaciones, transacciones PostgreSQL y aislamiento por usuario.

## Requisitos

- Node.js 20 o superior.
- PostgreSQL 14 o superior.

## Levantar el proyecto en Codespaces

### 1. Crear PostgreSQL

```bash
docker run --name lend-me-a-book-db \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=lend_me_a_book \
  -p 5432:5432 \
  -d postgres:16-alpine
```

Comprueba que esté disponible:

```bash
docker ps
docker exec lend-me-a-book-db pg_isready -U postgres -d lend_me_a_book
```

### 2. Configurar el backend

```bash
cp .env.example .env
```

El archivo `.env` debe contener:

```env
NODE_ENV=development
PORT=3000
DATABASE_URL=postgres://postgres:postgres@localhost:5432/lend_me_a_book
JWT_SECRET=cambia-esto-por-un-secreto-aleatorio-de-al-menos-32-caracteres
JWT_EXPIRES_IN=7d
CORS_ORIGIN=http://localhost:5173
```

No uses `export` en líneas separadas sin `export`: el proceso de npm necesita recibir las variables. Usar `.env` es la opción recomendada.

### 3. Instalar, migrar y iniciar el backend

```bash
npm install
npm run db:migrate
npm run dev
```

Verifica la API:

```bash
curl http://localhost:3000/health
```

La respuesta esperada es:

```json
{"status":"ok"}
```

### 4. Instalar e iniciar el frontend

En otra terminal:

```bash
npm --prefix frontend install
npm run frontend:dev -- --host 0.0.0.0
```

Abre el puerto **5173** desde la pestaña **Ports** de Codespaces. El frontend utiliza `/api` como proxy hacia el backend, por lo que el navegador no debe llamar directamente a `localhost:3000`.

### 5. Reiniciar después de cambios

Si detienes la terminal con `Ctrl+C`, vuelve a iniciar ambos procesos:

```bash
npm run dev
```

```bash
npm run frontend:dev -- --host 0.0.0.0
```

Para detener el contenedor PostgreSQL:

```bash
docker stop lend-me-a-book-db
```

Para volver a iniciarlo:

```bash
docker start lend-me-a-book-db
```

## Desplegar el frontend en Netlify

El archivo `netlify.toml` configura el build desde `frontend/`.

1. Importá el repositorio en Netlify.
2. Seleccioná **Deploy from Git**.
3. No definas manualmente el directorio base: Netlify leerá `netlify.toml`.
4. Configurá `VITE_API_URL` con la URL HTTPS pública del backend.
5. Desplegá el sitio.

Mientras el backend esté local, el frontend desplegado no podrá usarlo. Primero debe existir una API pública.

## Desplegar el backend en Render

El archivo `render.yaml` configura el servicio web gratuito:

1. Entrá a Render y elegí **New → Blueprint**.
2. Conectá el repositorio `fiorigabriel6-cyber/Lend-me-a-book-`.
3. Render detectará `render.yaml`.
4. Cuando solicite `DATABASE_URL`, agregá la URL PostgreSQL pública.
5. Desplegá el servicio.
6. Copiá la URL HTTPS generada, por ejemplo `https://lend-me-a-book-api.onrender.com`.

La instancia gratuita se suspende después de inactividad y puede tardar aproximadamente un minuto en volver a iniciar. La base PostgreSQL gratuita de Render expira 30 días después de su creación.

## Configuración avanzada

```bash
cp .env.example .env
npm install
npm run db:migrate
npm run dev

# En otra terminal
npm --prefix frontend install
npm run frontend:dev
```

Variables principales:

| Variable | Descripción |
| --- | --- |
| `DATABASE_URL` | Conexión PostgreSQL |
| `JWT_SECRET` | Secreto de al menos 32 caracteres |
| `JWT_EXPIRES_IN` | Vigencia del token (`7d` por defecto) |
| `CORS_ORIGIN` | Origen permitido; admite varios separados por coma |
| `ISBN_PROVIDER` | `openlibrary` o `google` |
| `GOOGLE_BOOKS_API_KEY` | Clave opcional para Google Books |
| `PRIVACY_RADIUS_METERS` | Radio visible en el mapa, 300 por defecto |
| `PRIVACY_MIN_METERS` | Distancia mínima del jitter, 80 por defecto |
| `PRIVACY_MAX_METERS` | Distancia máxima del jitter, 220 por defecto |
| `REMINDER_CRON` | Expresión cron diaria, `0 9 * * *` por defecto |

Para el frontend, copia `frontend/.env.example` como `frontend/.env` solo si necesitas cambiar el destino del API o los tiles:

| Variable | Descripción |
| --- | --- |
| `VITE_API_URL` | URL pública del backend; dejar vacía en desarrollo para usar el proxy `/api` |
| `VITE_MAP_TILE_URL` | URL del proveedor de tiles; por defecto usa OSM France/HOT |

## Alta móvil y escaneo ISBN

Desde celulares, el botón **Agregar libro** permanece disponible en la barra inferior. El formulario permite:

- Escanear el código de barras ISBN con la cámara.
- Enfoque continuo, resolución alta y guía visual para mejorar la lectura.
- Reenfoque automático después de iniciar la cámara.
- Ingresar el ISBN manualmente.
- Consultar los datos en OpenLibrary o Google Books.
- Completar el libro manualmente si no se encuentra.

El escaneo requiere HTTPS y permiso de cámara. En Codespaces, abre el puerto 5173 desde la URL HTTPS publicada por Codespaces; `localhost` desde el celular no es un contexto seguro. Si el navegador rechaza la cámara, habilita el permiso en los ajustes del sitio y vuelve a intentarlo. En navegadores sin soporte de cámara, la carga manual sigue disponible.

## Mapa y tiles

El servidor oficial `tile.openstreetmap.org` puede bloquear solicitudes realizadas desde entornos automatizados o aplicaciones que no cumplen su política de uso. El proyecto usa **OSM France/HOT** mediante Leaflet, sin API key y con atribución a OpenStreetMap y OSM France.

Para producción con mucho tráfico, conviene:

- Proxyar los tiles desde un servidor propio.
- Usar un proveedor comercial con límites y SLA.
- Añadir caché y respetar la política del proveedor elegido.

No se muestran marcadores exactos: el backend guarda una posición aproximada y el frontend dibuja únicamente círculos de 300 m.

## Endpoints

Todas las rutas salvo `/health` y `/api/auth/*` requieren `Authorization: Bearer <token>`.

| Método | Ruta | Uso |
| --- | --- | --- |
| `GET` | `/health` | Estado del servicio |
| `POST` | `/api/auth/register` | Crear usuario |
| `POST` | `/api/auth/login` | Iniciar sesión |
| `GET` | `/api/auth/profile` | Perfil autenticado |
| `GET` | `/api/books` | Listar biblioteca |
| `POST` | `/api/books` | Agregar libro propio o recibido |
| `GET` | `/api/books/isbn/:isbn` | Consultar metadatos ISBN |
| `GET` | `/api/books/history` | Historial del usuario |
| `DELETE` | `/api/books/:id` | Eliminar libro sin préstamos activos |
| `PUT` | `/api/books/:id/rating` | Calificar libro |
| `GET` | `/api/messages` | Listar conversaciones |
| `POST` | `/api/messages` | Enviar mensaje |
| `PATCH` | `/api/messages/:id/read` | Marcar mensaje como leído |
| `DELETE` | `/api/messages/conversation/:otherUserId` | Eliminar chat para el usuario actual |
| `POST` | `/api/invitations` | Crear enlace de invitación |
| `GET` | `/api/invitations/:token` | Consultar invitación |
| `GET` | `/api/sync` | Obtener estado actualizado consolidado |
| `GET` | `/api/contacts` | Listar agenda |
| `POST` | `/api/contacts` | Crear contacto |
| `PATCH` | `/api/contacts/:id/favorite` | Alternar favorito |
| `DELETE` | `/api/contacts/:id` | Eliminar contacto sin préstamos activos |
| `GET` | `/api/loans` | Listar préstamos relacionados |
| `POST` | `/api/loans` | Crear solicitud de préstamo |
| `POST` | `/api/loans/request` | Solicitar un libro desde el perfil de un contacto |
| `GET` | `/api/contacts/:id` | Ver detalle y biblioteca disponible de un contacto |
| `POST` | `/api/loans/:id/accept` | Confirmar recepción y compartir zona |
| `POST` | `/api/loans/:id/return` | Registrar devolución |
| `GET` | `/api/loans/map` | Ubicaciones privadas activas |
| `GET` | `/api/notifications` | Listar notificaciones |
| `PATCH` | `/api/notifications/:id/read` | Marcar como leída |

## Reglas de negocio

- Un libro disponible puede prestarse una sola vez hasta su devolución.
- El préstamo comienza como `pending` y solo cambia a `active` al aceptarlo el receptor vinculado.
- Si se solicita GPS, el receptor debe enviar coordenadas válidas; la API guarda únicamente una posición aleatoria entre 80 y 220 m y publica un círculo de 300 m.
- Los libros recibidos en préstamo no pueden volver a prestarse como propios.
- Cada usuario solo puede ver y modificar sus recursos o préstamos donde participa.
- El job genera una sola alerta por préstamo y día cuando vence o vence dentro de dos días.

## Pruebas

```bash
npm test
```