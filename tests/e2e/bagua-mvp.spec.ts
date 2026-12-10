import { readFileSync } from 'node:fs';
import { randomBytes, randomInt } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const enabled = process.env.BAGUA_MVP_E2E === '1';
const base = '/bagua-master';
const api = '/api/gestion';
const headers = { 'X-Bagua-Request': '1' };

function adminPassword() {
  const file = readFileSync('artifacts/accesos-locales/mvp-admin.txt', 'utf8');
  const value = file.match(/^Contraseña: ([^\r\n]+)$/m)?.[1];
  if (!value) throw new Error('Falta la contraseña de la cuenta local de pruebas.');
  return value;
}

async function enter(page: Page, username: string, password: string, open = true) {
  if (open) await page.goto(base);
  await page.getByLabel('Usuario', { exact: true }).fill(username);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
}

async function localOnly(request: APIRequestContext) {
  const login = await request.post(`${api}/sesion`, {
    headers,
    data: { usuario: 'mvp-admin', password: adminPassword() },
  });
  expect(login.status()).toBe(200);
  const environment = await request.get(`${api}/entorno`);
  expect(await environment.json()).toMatchObject({ fixturesPermitidos: true, accesoLibre: false });
}

test.use({ trace: 'off', screenshot: 'off' });

test.describe('MVP en un destino local con datos sintéticos', () => {
  test.skip(!enabled, 'Requiere BAGUA_MVP_E2E=1 y una cuenta local mvp-admin.');
  test.use({ actionTimeout: 10_000 });

  test('Territorio coordina padrón, mapa y rutas con permisos de oficina', async ({
    page,
    request,
  }) => {
    await localOnly(request);
    await enter(page, 'mvp-admin', adminPassword());
    await expect(page.getByRole('heading', { name: 'Recolección', exact: true })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Espacios de trabajo' });
    await expect(nav.getByRole('link')).toHaveText([
      'Predios y personas',
      'Recolección',
      'Resultados',
    ]);
    await page.getByRole('button', { name: 'Cuenta de mvp-admin' }).click();
    await page.getByRole('menuitem', { name: 'Administración' }).click();
    await expect(page.getByRole('heading', { name: 'Usuarios y roles' })).toBeVisible();
    const office = `ofi-${randomBytes(4).toString('hex')}`;
    const password = randomBytes(6).toString('base64url').slice(0, 6);
    await page.getByLabel('Usuario nuevo').fill(office);
    await page.getByLabel('Nombre del personal').fill('Oficina de ensayo MVP');
    await page.getByLabel('Rol', { exact: true }).selectOption('registro');
    await page.getByLabel('Contraseña inicial').fill(password);
    await page.getByRole('button', { name: 'Guardar cuenta' }).click();
    await expect(page.getByText('Cuenta guardada.', { exact: true })).toBeVisible();
    const short = await request.post(`${api}/usuarios`, {
      headers,
      data: { usuario: 'abc', nombre: 'Corta', rol: 'operario', password },
    });
    expect(short.status()).toBe(400);
    await page.getByRole('button', { name: 'Cuenta de mvp-admin' }).click();
    await page.getByRole('menuitem', { name: 'Salir' }).click();
    await enter(page, office, password, false);
    await expect(
      page.getByRole('heading', { name: 'Predios y personas', exact: true }),
    ).toBeVisible();
    expect((await page.request.get(`${api}/usuarios`)).status()).toBe(403);
    await nav.getByRole('link', { name: 'Predios y personas' }).click();
    await expect(page.getByRole('heading', { name: 'Padrón municipal' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Predios' })).toBeVisible();
    const directory = page.locator('.tr-regions');
    const showMap = page.getByRole('button', { name: 'Ver mapa', exact: true });
    await directory.evaluate((node) => {
      node.scrollTop = 360;
    });
    const scrolled = await directory.evaluate((node) => node.scrollTop);
    expect(scrolled).toBeGreaterThan(0);
    await showMap.click();
    await page.getByRole('button', { name: 'Volver a predios' }).click();
    await expect(page.getByRole('table', { name: 'Predios' })).toBeVisible();
    await expect.poll(() => directory.evaluate((node) => node.scrollTop)).toBe(scrolled);
    await page.getByRole('button', { name: 'Importar', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Importar al padrón' })).toBeVisible();
    const importDialog = page.getByRole('dialog', { name: 'Importar al padrón' });
    await importDialog.locator('select').first().selectOption('json');
    const imported = `MVP-${randomBytes(4).toString('hex').toUpperCase()}`;
    await importDialog.getByLabel('Lote JSON').fill(
      JSON.stringify({
        version: 1,
        sintetico: true,
        predios: [
          { codigo: imported, direccion: 'Importación sintética MVP', sector: 'Ensayo MVP' },
        ],
      }),
    );
    await importDialog.getByRole('button', { name: /validar/i }).click();
    await expect(importDialog.getByText(imported, { exact: true })).toBeVisible();
    await importDialog.getByRole('button', { name: 'Aplicar lote validado' }).click();
    await expect(importDialog.getByText(/1 nuevos/)).toBeVisible();
    await page.getByRole('button', { name: 'Cerrar panel' }).click();
    const located = await request.get(`${api}/predios?ubicacion=verificada`);
    const parcel = (await located.json()).items.find(
      (item: { ubicacion: unknown }) => item.ubicacion,
    );
    expect(parcel).toBeDefined();
    const padronSearch = page.getByRole('searchbox', { name: 'Filtrar predios' });
    await padronSearch.fill(parcel.codigo);
    await page.getByRole('row').filter({ hasText: parcel.codigo }).first().click();
    await expect(page.getByRole('heading', { name: parcel.direccion, exact: true })).toBeVisible();
    const dossier = page.url();
    await expect(page.getByRole('heading', { name: 'Personas vinculadas' })).toBeVisible();
    await expect(page.locator('.pr-predio-record details')).toHaveCount(0);
    const qr = page.getByRole('button', { name: 'Abrir etiqueta QR del predio' });
    await expect(qr).toBeVisible();
    await qr.focus();
    await qr.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Etiqueta QR', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(qr).toBeFocused();
    await page.getByRole('button', { name: 'Historial y otros datos' }).click();
    await expect(page.getByRole('dialog', { name: 'Historial y otros datos' })).toBeVisible();
    await expect(page).toHaveURL(dossier);
    await page.getByRole('button', { name: 'Cerrar panel' }).click();
    const expandMap = page.getByRole('button', { name: 'Ampliar mapa' });
    if (await expandMap.count()) await expandMap.click();
    else await showMap.click();
    await expect(page.locator('.maplibregl-canvas')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Centrar en Bagua' })).toBeEnabled();
    await expect(page.locator('.bm-predio-marker')).toHaveCount(1);
    const map = page.getByTestId('bagua-master-map');
    await expect(map).toHaveAttribute('data-idle', 'true');
    await page.getByRole('button', { name: 'Acercar', exact: true }).click();
    await expect(map).toHaveAttribute('data-idle', 'true');
    const zoomed = await map.getAttribute('data-zoom');
    await page.getByRole('button', { name: 'Volver a la ficha' }).click();
    await expect(page.getByRole('heading', { name: parcel.direccion, exact: true })).toBeVisible();
    if (await expandMap.count()) await expandMap.click();
    else await showMap.click();
    await expect(map).toHaveAttribute('data-zoom', zoomed!);
    await expect(page.getByRole('button', { name: /Vista 3D/ })).toHaveCount(0);
    await page.getByRole('combobox', { name: /buscar nombre, dirección/i }).fill(parcel.codigo);
    await page.getByRole('option').filter({ hasText: parcel.codigo }).first().click();
    await expect(page).toHaveURL(new RegExp(`/bagua-master/territorio\\?.*predio=${parcel.id}`));
    await expect(page.getByRole('heading', { name: parcel.direccion, exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Volver a predios' }).click();
    await expect(padronSearch).toHaveValue(parcel.codigo);
    await showMap.click();
    await page.getByTestId('bm-rutas-boton').click();
    await page.getByTestId('bm-ruta-MUN-1001').click();
    await expect(map).toHaveAttribute('data-ruta-seleccionada', 'MUN-1001');
    await page.getByRole('button', { name: 'Volver a la ficha' }).click();
    const routeSummary = page.getByTestId('op-programacion');
    await expect(
      routeSummary.getByRole('button', { name: 'Cambiar programación' }).first(),
    ).toBeVisible();
    await expect(routeSummary).not.toContainText(/DWG|CRS|Longitud de trazos|Georreferenciada/i);
    await nav.getByRole('link', { name: 'Resultados' }).click();
    await expect(page.getByRole('heading', { name: 'Resultados de participación' })).toBeVisible();
    const exported = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Exportar CSV' }).click();
    expect((await exported).suggestedFilename()).toBe('bagua-participacion.csv');
  });

  test('programación excepcional y suspensión conservan la recurrencia', async ({ request }) => {
    await localOnly(request);
    const existing = await request.get(`${api}/programaciones`);
    const p = (await existing.json()).items.find(
      (item: { servicio: string }) => item.servicio === 'convencional',
    );
    expect(p).toBeDefined();
    const newSchedule = {
      clave: '5e69fedd-cff0-4430-8b02-0d60c80d1141',
      ruta: p.ruta,
      servicio: 'organicos',
      dias: [7],
      horaInicio: '23:50',
      horaFin: '00:00',
      sectores: ['Ensayo MVP'],
      motivo: 'Horario nocturno de prueba sintética',
    };
    const registration = await request.post(`${api}/programaciones`, {
      headers,
      data: newSchedule,
    });
    expect([200, 201]).toContain(registration.status());
    const inserted = await registration.json();
    const repeated = await request.post(`${api}/programaciones`, { headers, data: newSchedule });
    expect(repeated.status()).toBe(200);
    expect(await repeated.json()).toMatchObject({ id: inserted.id, repetida: true });
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + randomInt(80, 9000));
    const dateString = () => date.toISOString().slice(0, 10);
    const before = dateString();
    date.setUTCDate(date.getUTCDate() + 1);
    const during = dateString();
    date.setUTCDate(date.getUTCDate() + 1);
    const after = dateString();
    const program = async (day: string) => {
      const res = await request.get(`${api}/programaciones?fecha=${day}`);
      expect(res.status()).toBe(200);
      return (await res.json()).items.find((item: { id: string }) => item.id === p.id);
    };
    const original = await program(before);
    const body = {
      dias: p.dias,
      horaInicio: '16:00',
      horaFin: '00:00',
      desde: during,
      hasta: during,
      motivo: 'Prueba sintética de turno excepcional',
      vehiculo: p.vehiculo,
      vehiculoPlaca: p.vehiculoPlaca,
      operador: p.operador,
      sectores: p.sectores,
    };
    const change = await request.put(`${api}/programaciones/${p.id}`, { headers, data: body });
    expect(change.status()).toBe(200);
    expect((await program(before)).horaInicio).toBe(original.horaInicio);
    expect((await program(during)).horaInicio).toBe('16:00');
    expect((await program(after)).horaInicio).toBe(original.horaInicio);
    const notice = await request.post(`${api}/avisos`, {
      headers,
      data: {
        tipo: 'suspension',
        titulo: 'Prueba sintética de suspensión',
        mensaje: 'Sólo para comprobar la suspensión temporal.',
        programaciones: [p.id],
        desde: during,
        hasta: during,
      },
    });
    expect(notice.status()).toBe(201);
    expect((await program(during)).suspendida).toBe(true);
    expect((await program(after)).suspendida).toBe(false);
    const { id } = await notice.json();
    expect(
      (
        await request.post(`${api}/avisos/${id}/retirar`, {
          headers,
          data: { motivo: 'Fin de la prueba sintética' },
        })
      ).status(),
    ).toBe(204);
  });

  test('Servicios, ficha territorial y Resultados comparten la visita y su inscripción', async ({
    page,
    request,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'El contrato de escritura se verifica una vez.');
    await localOnly(request);
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
    const code = `INT-${randomBytes(5).toString('hex').toUpperCase()}`;
    const address = `Predio sintético de integración ${code}`;
    const sector = `Ensayo ${code}`;
    const created = await request.post(`${api}/predios`, {
      headers,
      data: { codigo: code, direccion: address, sector },
    });
    expect(created.status()).toBe(201);
    const { id: predio } = await created.json();
    const catalog = await request.get(`${api}/catalogos`);
    const service = (await catalog.json()).servicios.find(
      (s: { codigo: string }) => s.codigo === 'SIM-ORGANICOS',
    );
    const enrolled = await request.post(`${api}/predios/${predio}/participaciones`, {
      headers,
      data: {
        servicioId: service.id,
        periodo: { desde: date, evidencia: 'Prueba sintética de integración' },
      },
    });
    expect(enrolled.status()).toBe(201);
    const { id: membership } = await enrolled.json();
    await page.goto(`${base}/servicios/organicos`);
    await enter(page, 'mvp-admin', adminPassword(), false);
    const search = page.getByRole('searchbox', { name: 'Buscar participante' });
    await search.fill(code);
    await page.getByRole('link', { name: address }).click();
    const detail = page.getByRole('dialog', { name: 'Predio', exact: true });
    await expect(detail.getByRole('heading', { name: address })).toBeVisible();
    await detail.getByRole('button', { name: 'Editar inscripción' }).click();
    const edit = page.getByRole('dialog', { name: 'Editar inscripción' });
    await edit.getByLabel('Sector del programa').fill(sector);
    await edit.getByRole('button', { name: 'Guardar inscripción' }).click();
    await expect(edit).toHaveCount(0);
    await expect(detail.getByText('Inscripción actualizada.')).toBeVisible();
    const stale = await request.put(`${api}/participantes/${membership}`, {
      headers,
      data: {
        servicio: 'organicos',
        antes: { zona: null, habitantes: null },
        cambios: { zona: 'Otra zona', habitantes: null },
      },
    });
    expect(stale.status()).toBe(409);
    await detail.getByRole('button', { name: 'Cerrar panel' }).click();
    await page.getByRole('button', { name: `Registrar visita en ${address}` }).click();
    const visit = page.getByRole('dialog', { name: /Registrar visita/ });
    await visit.getByRole('radio', { name: 'Entregó', exact: true }).check();
    await expect(visit.locator('input[inputmode="decimal"]')).toHaveCount(0);
    await visit.getByRole('button', { name: 'Guardar visita' }).click();
    await expect(visit).toHaveCount(0);
    await expect(search).toHaveValue(code);
    await expect(page.getByRole('listitem').filter({ hasText: address })).toContainText('Entregó');
    await page.getByRole('link', { name: address, exact: true }).click();
    await expect(detail.getByText('1 de 1 visitas con entrega')).toBeVisible();
    await detail.getByRole('button', { name: 'Cerrar panel' }).click();
    await page.getByRole('button', { name: 'Actividad', exact: true }).click();
    await page.getByRole('combobox', { name: 'Sector', exact: true }).selectOption(sector);
    await expect(page.getByRole('row').filter({ hasText: address })).toContainText('Entregó');
    await page.getByRole('link', { name: 'Resultados' }).click();
    await page.getByRole('combobox', { name: 'Programa', exact: true }).selectOption('organicos');
    await page.getByRole('combobox', { name: 'Sector', exact: true }).selectOption(sector);
    await page.getByRole('button', { name: /^Visitas registradas/ }).click();
    await expect(page.getByRole('row').filter({ hasText: address })).toContainText('Entregó');
    const report = async () =>
      (
        await request.get(
          `${api}/resultados/participacion?${new URLSearchParams({
            servicio: 'organicos',
            desde: date,
            hasta: date,
            sector,
          })}`,
        )
      ).json();
    expect(await report()).toMatchObject({ inscritos: 1, visitas: 1, entrego: 1, kg: null });
    const changeArchive = (archivado: boolean, version: number) =>
      request.post(`${api}/predios/${predio}/archivo`, {
        headers,
        data: { archivado, version, motivo: 'Prueba de archivo reversible en Resultados' },
      });
    const archived = await changeArchive(true, 1);
    expect(archived.status()).toBe(200);
    expect(await report()).toMatchObject({ inscritos: 0, visitas: 1, entrego: 1 });
    expect((await changeArchive(false, (await archived.json()).version)).status()).toBe(200);
    expect(await report()).toMatchObject({ inscritos: 1, visitas: 1, entrego: 1 });
  });

  test('operario registra por QR sin conexión y la visita llega a la API sin duplicados', async ({
    page,
    request,
    context,
  }) => {
    await localOnly(request);
    const username = `ope-${randomBytes(4).toString('hex')}`;
    const password = randomBytes(6).toString('base64url').slice(0, 6);
    const user = await request.post(`${api}/usuarios`, {
      headers,
      data: { usuario: username, nombre: 'Operario de ensayo MVP', rol: 'operario', password },
    });
    expect(user.status()).toBe(201);
    const unique = randomBytes(4).toString('hex');
    await enter(page, username, password);
    await expect(page.getByRole('heading', { name: 'Mi jornada' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Espacios de trabajo' })).toHaveCount(0);
    expect((await page.request.get(`${api}/predios`)).status()).toBe(403);
    expect((await page.request.get(`${api}/usuarios`)).status()).toBe(403);
    expect((await page.request.get(`${api}/personas?q=persona`)).status()).toBe(403);
    await page.getByRole('button', { name: 'Inscribir participante' }).click();
    const enrollmentForm = page.getByRole('dialog', { name: 'Inscribir participante' });
    await enrollmentForm
      .getByLabel('Dirección', { exact: true })
      .fill(`Visita sintética MVP ${unique}`);
    await enrollmentForm.getByLabel('Sector', { exact: true }).fill('Ensayo MVP');
    await enrollmentForm.getByLabel('Nombre y apellidos').fill('Persona sintética MVP');
    await enrollmentForm.getByRole('checkbox', { name: /Autorizo/ }).check();
    await enrollmentForm.getByRole('checkbox', { name: 'Generar etiqueta QR' }).check();
    const created = page.waitForResponse(
      (res) =>
        res.url().endsWith('/api/gestion/empadronamiento') && res.request().method() === 'POST',
    );
    await enrollmentForm.getByRole('button', { name: 'Inscribir', exact: true }).click();
    const enrollment = await created;
    expect(enrollment.status()).toBe(201);
    const enrolled = await enrollment.json();
    await expect(enrollmentForm.getByText(/Inscrito con el código/)).toBeVisible();
    await enrollmentForm.getByRole('button', { name: 'Listo' }).click();
    await page.getByRole('button', { name: 'Buscar', exact: true }).first().click();
    const search = page.getByRole('searchbox', { name: /Buscar dirección/ });
    await search.fill(`Visita sintética MVP ${unique}`);
    await page.getByRole('button', { name: 'Buscar', exact: true }).last().click();
    await expect(
      page.getByTestId('cp-lista').getByText(`Visita sintética MVP ${unique}`),
    ).toBeVisible();
    await search.fill(`Dirección inexistente ${unique}`);
    await page.getByRole('button', { name: 'Buscar', exact: true }).last().click();
    await expect(page.getByText(/No encontramos participantes/)).toBeVisible();
    await page.goto(`${base}/q/${enrolled.sticker}`);
    const qr = page.getByTestId('qr-visita');
    await expect(qr.getByText(`Visita sintética MVP ${unique}`)).toBeVisible();
    await context.setOffline(true);
    await qr.getByRole('button', { name: 'No entregó' }).click();
    await expect(qr.getByText('Por enviar', { exact: true })).toBeVisible();
    await expect(page.getByTestId('cp-cola')).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByTestId('cp-cola')).toHaveCount(0, { timeout: 35_000 });
    const review = await page.request.post(`${api}/campo/revisiones`, {
      headers,
      data: {
        participacionId: enrolled.participacionId,
        tema: 'direccion',
        detalle: 'Verificar la numeración de la prueba sintética.',
      },
    });
    expect(review.status()).toBe(201);
    expect((await page.request.get(`${api}/campo/revisiones`)).status()).toBe(403);
    const pending = await request.get(`${api}/campo/revisiones`);
    expect(pending.status()).toBe(200);
    const { id: reviewId } = await review.json();
    expect((await pending.json()).items).toContainEqual(
      expect.objectContaining({ id: reviewId, predioId: enrolled.predioId }),
    );
    expect(
      (
        await request.post(`${api}/campo/revisiones/${reviewId}/resolver`, {
          headers,
          data: { resolucion: 'Numeración revisada en la prueba.' },
        })
      ).status(),
    ).toBe(204);
    const detail = await request.get(`${api}/predios/${enrolled.predioId}/operacion`);
    expect(detail.status()).toBe(200);
    const activities = (await detail.json()).participaciones.find(
      (p: { id: string }) => p.id === enrolled.participacionId,
    );
    expect(activities.recientes).toHaveLength(1);
    expect(activities.recientes[0].resultado).toBe('no_entrego');
    const date = activities.recientes[0].fecha;
    const report = await request.get(
      `${api}/resultados/participacion?${new URLSearchParams({
        servicio: 'reciclables',
        desde: date,
        hasta: date,
        sector: 'Ensayo MVP',
        detalle: 'no_entrego',
      })}`,
    );
    expect(report.status()).toBe(200);
    expect((await report.json()).items).toContainEqual(
      expect.objectContaining({
        predioId: enrolled.predioId,
        fecha: date,
        resultado: 'no_entrego',
      }),
    );
  });
});
