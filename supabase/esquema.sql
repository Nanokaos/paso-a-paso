-- Paso a paso: esquema de datos
-- Solo los miembros (perfiles) pueden leer; solo el admin (Daniel / Claude con su sesión) crea contenido.

create table if not exists public.perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nombre text not null,
  rol text not null check (rol in ('madre','admin'))
);

create table if not exists public.tareas (
  id uuid primary key default gen_random_uuid(),
  clave text unique not null,
  fecha date not null default current_date,
  tipo text not null check (tipo in ('ir','llamar','web','hecho','urgente','entrevista','otro')),
  titulo text not null,
  descripcion text,
  empresa text,
  pueblo text,
  direccion text,
  horario text,
  telefono text,
  enlace text,
  guion text,
  prioridad int not null default 3,
  opcional boolean not null default false,
  estado text not null default 'pendiente' check (estado in ('pendiente','hecha','no_se_puede','pospuesta')),
  motivo text,
  pospuesta_a date,
  actualizado_por text,
  actualizado_en timestamptz,
  origen text,
  creado timestamptz not null default now()
);

create table if not exists public.candidaturas (
  id uuid primary key default gen_random_uuid(),
  clave text unique not null,
  fuente text not null default 'InfoJobs',
  empresa text,
  puesto text,
  localidad text,
  jornada text,
  salario text,
  enlace text,
  fecha_inscripcion date default current_date,
  estado text not null default 'inscrita',
  ultima_novedad text,
  actualizado timestamptz not null default now()
);

create table if not exists public.informes (
  fecha date primary key,
  resumen_madre text,
  informe_daniel text,
  mercado text,
  consejos text,
  creado timestamptz not null default now()
);

create table if not exists public.suscripciones_push (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text unique not null,
  p256dh text not null,
  auth text not null,
  creado timestamptz not null default now()
);

-- Claves de notificaciones: solo accesible con la clave de servicio (función avisar)
create table if not exists public.vapid (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  private_key text not null
);

alter table public.perfiles enable row level security;
alter table public.tareas enable row level security;
alter table public.candidaturas enable row level security;
alter table public.informes enable row level security;
alter table public.suscripciones_push enable row level security;
alter table public.vapid enable row level security;
revoke all on public.vapid from anon, authenticated;

create or replace function public.es_miembro() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.perfiles where id = auth.uid()) $$;

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.perfiles where id = auth.uid() and rol = 'admin') $$;

-- perfiles
drop policy if exists perfiles_leer on public.perfiles;
create policy perfiles_leer on public.perfiles for select to authenticated using (public.es_miembro());

-- tareas: leer miembros; marcar estado miembros; crear/borrar admin
drop policy if exists tareas_leer on public.tareas;
create policy tareas_leer on public.tareas for select to authenticated using (public.es_miembro());
drop policy if exists tareas_actualizar on public.tareas;
create policy tareas_actualizar on public.tareas for update to authenticated using (public.es_miembro()) with check (public.es_miembro());
drop policy if exists tareas_crear on public.tareas;
create policy tareas_crear on public.tareas for insert to authenticated
  with check (public.es_admin() or (public.es_miembro() and titulo ilike 'Daniel:%' and origen = 'ayuda'));
drop policy if exists tareas_borrar on public.tareas;
create policy tareas_borrar on public.tareas for delete to authenticated using (public.es_admin());

-- candidaturas e informes: leer miembros; escribir admin
drop policy if exists cand_leer on public.candidaturas;
create policy cand_leer on public.candidaturas for select to authenticated using (public.es_miembro());
drop policy if exists cand_escribir on public.candidaturas;
create policy cand_escribir on public.candidaturas for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists inf_leer on public.informes;
create policy inf_leer on public.informes for select to authenticated using (public.es_miembro());
drop policy if exists inf_escribir on public.informes;
create policy inf_escribir on public.informes for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- suscripciones: cada uno las suyas
drop policy if exists push_propias on public.suscripciones_push;
create policy push_propias on public.suscripciones_push for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.es_miembro());

create index if not exists tareas_fecha_idx on public.tareas (fecha);
create index if not exists tareas_estado_idx on public.tareas (estado);

-- Ampliaciones
alter table public.tareas add column if not exists sobre_empresa text;
