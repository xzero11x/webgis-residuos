import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { management, ROLE_LABEL, type User } from './api';
import { useWorkspaceEdits } from './workspace-edits-context';

type Account = User & { activo: boolean; version: number };
export function Users() {
  const client = useQueryClient(),
    edits = useWorkspaceEdits();
  const [selected, setSelected] = useState<Account | null>(null);
  const [role, setRole] = useState<User['rol']>('operario');
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(8);
  const [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const query = useQuery({
    queryKey: ['gestion', 'usuarios'],
    queryFn: () => management<{ items: Account[] }>('/usuarios'),
    retry: false,
  });
  const programs = useQuery({
    queryKey: ['gestion', 'programaciones'],
    queryFn: () =>
      management<{ items: { id: string; nombre: string; servicio: string }[] }>('/programaciones'),
    enabled: role === 'operario',
  });
  const matching =
    query.data?.items.filter((account) =>
      [account.usuario, account.nombre, ROLE_LABEL[account.rol]].some((part) =>
        part.toLowerCase().includes(filter.trim().toLowerCase()),
      ),
    ) ?? [];
  return (
    <section className="gm-single">
      <h3>Usuarios y roles</h3>
      <p>
        Gerencia supervisa los programas. Oficina administra el padrón y la programación. Campo
        inscribe participantes y registra visitas. Administración técnica gestiona los accesos.
      </p>
      <label>
        Buscar cuenta
        <input
          className="pr-field"
          type="search"
          value={filter}
          placeholder="Usuario, nombre o rol"
          onChange={(event) => {
            setFilter(event.target.value);
            setLimit(8);
          }}
        />
      </label>
      {query.isPending ? (
        <p role="status">Cargando cuentas…</p>
      ) : query.isError ? (
        <div role="alert">
          <p>No se pudieron consultar las cuentas. Revisa tus permisos.</p>
          <Button onClick={() => void query.refetch()}>Reintentar cuentas</Button>
        </div>
      ) : (
        <ul className="gm-records">
          {matching.slice(0, limit).map((account) => (
            <li key={account.id}>
              <strong>{account.usuario}</strong>
              <span>
                {account.nombre} · {ROLE_LABEL[account.rol]} ·{' '}
                {account.activo ? 'Activa' : 'Inactiva'}
              </span>
              <Button
                variant="outline"
                disabled={pending}
                onClick={() =>
                  edits.run(() => {
                    setSelected(account);
                    setRole(account.rol);
                    setError('');
                    setMessage('');
                  })
                }
              >
                Editar cuenta {account.usuario}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {query.isSuccess && !matching.length && <p>No hay cuentas con esa búsqueda.</p>}
      {matching.length > limit && (
        <Button variant="ghost" onClick={() => setLimit((current) => current + 8)}>
          Mostrar más cuentas
        </Button>
      )}
      <Button
        variant="outline"
        disabled={pending}
        onClick={() =>
          edits.run(() => {
            setSelected(null);
            setRole('operario');
          })
        }
      >
        Nueva cuenta
      </Button>
      <form
        className="gm-form"
        data-unsaved-form
        key={selected?.id ?? 'nueva'}
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget,
            f = new FormData(form);
          setPending(true);
          setError('');
          setMessage('');
          try {
            await management(
              selected ? `/usuarios/${selected.id}` : '/usuarios',
              selected ? 'PATCH' : 'POST',
              selected
                ? {
                    nombre: f.get('nombre'),
                    rol: role,
                    campoProgramacion: f.get('campoProgramacion') || null,
                    activo: f.get('activo') === 'on',
                    version: selected.version,
                  }
                : {
                    usuario: f.get('usuario'),
                    nombre: f.get('nombre'),
                    rol: role,
                    campoProgramacion: f.get('campoProgramacion') || null,
                    password: f.get('password'),
                  },
            );
            edits.saved();
            setSelected(null);
            setRole('operario');
            form.reset();
            await client.invalidateQueries({ queryKey: ['gestion', 'usuarios'] });
            setMessage('Cuenta guardada.');
          } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo guardar.');
          } finally {
            setPending(false);
          }
        }}
      >
        <h4>{selected ? `Editar ${selected.usuario}` : 'Crear cuenta'}</h4>
        {!selected && (
          <label>
            Usuario nuevo
            <input
              name="usuario"
              autoComplete="off"
              spellCheck={false}
              minLength={4}
              maxLength={50}
              pattern="[^\s]+"
              required
            />
          </label>
        )}
        <label>
          Nombre del personal
          <input
            name="nombre"
            defaultValue={selected?.nombre}
            required
            minLength={2}
            maxLength={120}
          />
        </label>
        <label>
          Rol
          <select
            name="rol"
            aria-label="Rol"
            value={role}
            onChange={(e) => setRole(e.target.value as User['rol'])}
          >
            {Object.entries(ROLE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {role === 'operario' && (
          <label>
            Jornada asignada (opcional)
            <select name="campoProgramacion" defaultValue={selected?.campo_programacion_id ?? ''}>
              <option value="">Sin ruta asignada</option>
              {programs.data?.items
                .filter((p) => p.servicio === 'organicos' || p.servicio === 'reciclables')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
            </select>
          </label>
        )}
        {selected ? (
          <label>
            <input type="checkbox" name="activo" defaultChecked={selected.activo} />
            Cuenta activa
          </label>
        ) : (
          <label>
            Contraseña inicial (mínimo 6 caracteres)
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={6}
              maxLength={200}
              required
            />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={pending}>
          {pending ? 'Guardando…' : 'Guardar cuenta'}
        </Button>
      </form>
      {selected && (
        <PasswordReset
          key={selected.id}
          account={selected}
          onSaved={() => {
            setSelected(null);
            setRole('operario');
            setMessage('Contraseña restablecida. Se revocaron todas las sesiones de la cuenta.');
          }}
        />
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
function PasswordReset({ account, onSaved }: { account: Account; onSaved: () => void }) {
  const client = useQueryClient(),
    edits = useWorkspaceEdits();
  const [error, setError] = useState(''),
    [pending, setPending] = useState(false);
  return (
    <details>
      <summary>Restablecer contraseña de {account.usuario}</summary>
      <p>
        Solo para recuperar el acceso de otra cuenta activa. Requiere tu contraseña administrativa y
        revoca todas las sesiones de la cuenta seleccionada. Entrega la nueva contraseña por un
        canal autorizado.
      </p>
      <form
        className="gm-form"
        data-unsaved-form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setError('');
          if (f.get('nueva') !== f.get('confirmar')) {
            setError('Las contraseñas nuevas no coinciden.');
            return;
          }
          setPending(true);
          try {
            await management(`/usuarios/${account.id}/password`, 'POST', {
              actualAdministrador: f.get('actualAdministrador'),
              nueva: f.get('nueva'),
              motivo: f.get('motivo'),
              version: account.version,
            });
            edits.saved();
            await client.invalidateQueries({ queryKey: ['gestion', 'usuarios'] });
            onSaved();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo restablecer.');
          } finally {
            setPending(false);
          }
        }}
      >
        <label>
          Tu contraseña administrativa
          <input
            name="actualAdministrador"
            type="password"
            autoComplete="current-password"
            required
            maxLength={200}
          />
        </label>
        <label>
          Nueva contraseña para la cuenta
          <input
            name="nueva"
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            maxLength={200}
          />
        </label>
        <label>
          Confirmar contraseña para la cuenta
          <input
            name="confirmar"
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            maxLength={200}
          />
        </label>
        <label>
          Motivo del restablecimiento
          <textarea name="motivo" required minLength={5} maxLength={1000} />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={pending || !account.activo}>
          {pending ? 'Restableciendo…' : 'Restablecer contraseña y revocar sesiones'}
        </Button>
      </form>
    </details>
  );
}
export function PasswordChange() {
  const client = useQueryClient(),
    edits = useWorkspaceEdits();
  const [pending, setPending] = useState(false),
    [error, setError] = useState('');
  return (
    <section className="gm-single">
      <h3>Cambiar mi contraseña</h3>
      <p>Al guardar se cerrarán todas tus sesiones. Ingresa nuevamente con la nueva contraseña.</p>
      <form
        className="gm-form"
        data-unsaved-form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setPending(true);
          setError('');
          if (f.get('nueva') !== f.get('confirmar')) {
            setError('Las contraseñas nuevas no coinciden.');
            setPending(false);
            return;
          }
          try {
            await management('/password', 'POST', {
              actual: f.get('actual'),
              nueva: f.get('nueva'),
            });
            edits.saved();
            client.removeQueries({
              predicate: (query) =>
                query.queryKey[0] === 'gestion' && query.queryKey[1] !== 'sesion',
            });
            await client.resetQueries({ queryKey: ['gestion', 'sesion'] });
          } catch (err) {
            setError(err instanceof Error ? err.message : 'No se pudo cambiar.');
          } finally {
            setPending(false);
          }
        }}
      >
        <label>
          Contraseña actual
          <input name="actual" type="password" autoComplete="current-password" required />
        </label>
        <label>
          Nueva contraseña
          <input
            name="nueva"
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            maxLength={200}
          />
        </label>
        <label>
          Confirmar nueva contraseña
          <input
            name="confirmar"
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            maxLength={200}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={pending}>
          {pending ? 'Actualizando…' : 'Guardar contraseña y cerrar sesiones'}
        </Button>
      </form>
    </section>
  );
}
