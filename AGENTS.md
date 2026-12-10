# Contexto del Proyecto: Lend me a book

## Objetivo
Aplicación web responsive (Mobile-First) para gestionar bibliotecas personales, registrar préstamos de libros (dados y recibidos), recibir alertas de vencimiento y visualizar la zona aproximada de los libros prestados sin fricciones sociales.

## Reglas de Negocio Innegociables
1. **Sin solicitudes de amistad:** Cada usuario gestiona su propia lista de contactos (`favorite_contacts`) importados de su agenda o cargados manualmente, con marca de favorito (`is_favorite`). Si el teléfono/email coincide con un `users.id`, se vincula automáticamente.
2. **Cuenta obligatoria del receptor:** Para confirmar recepción y activar ubicación en el mapa, el receptor debe iniciar sesión/registrarse y confirmar el préstamo.
3. **Privacidad en el mapa (Radio 300 m estilo Airbnb):**
   - Nunca almacenar coordenadas GPS exactas en la base de datos.
   - El backend aplica un desplazamiento aleatorio (`jitter` de 80 a 220 metros) antes de persistir `approx_lat` y `approx_lng`.
   - El frontend dibuja únicamente un círculo de `radius_meters = 300` en Leaflet + OpenStreetMap (sin pin exacto ni API keys de pago).
4. **Historial inmutable:** Todo préstamo cerrado (`returned`) vuelve el libro a `available` y queda registrado en `loans` para el historial.

## Stack Tecnológico
- **Backend (`/backend`):** Node.js (v18+), Express, PostgreSQL (`pg`), autenticación con JWT (`jsonwebtoken` + `bcryptjs`).
- **Frontend (`/frontend`):** SPA responsive Mobile-First, Leaflet con tiles estándar de OpenStreetMap (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`), integración con OpenLibrary API para búsqueda por ISBN.
- **Base de datos:** PostgreSQL (esquema definido en `docs/schema.sql`).

## Convenciones de Desarrollo
- Mantener la estructura modular del backend (`config/`, `controllers/`, `middleware/`, `routes/`, `services/`, `jobs/`).
- No hardcodear secretos ni URLs de base de datos; usar variables de entorno (`.env`).
- Documentación detallada de MER y contratos de API en `docs/ARCHITECTURE.md`.