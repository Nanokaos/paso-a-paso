# Paso a paso

App web sencilla (instalable en el móvil) con el plan diario de búsqueda de empleo.

- Código público; **los datos no están aquí**: viven en Supabase, protegidos con usuario y contraseña y reglas de seguridad por fila.
- `supabase/esquema.sql`: tablas y reglas.
- `supabase/functions/avisar`: envía las notificaciones.
- Cada día, una tarea programada de Claude entra con la sesión de Daniel y carga el plan con `window.pasoAPaso.cargar(...)`.
