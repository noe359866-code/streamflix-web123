import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

// Los workflows se validan aquí porque un error de esquema no rompe los tests:
// GitHub simplemente se niega a ejecutar el archivo. Ya pasó con un `default`
// de un input `choice` que no estaba entre sus `options`: el aportador no se
// ejecutó nunca (ni el cron ni el botón) y desde fuera parecía "no hace nada".

const DIR = '.github/workflows';
const archivos = readdirSync(DIR).filter(name => /\.ya?ml$/.test(name)).sort();
const leer = name => readFileSync(`${DIR}/${name}`, 'utf8');
const datos = name => {
  const doc = parse(leer(name));
  // `on` es un booleano en YAML 1.1, así que según el parser aparece como true.
  const triggers = doc.on ?? doc[true] ?? doc[String(true)];
  return { doc, triggers };
};

test('todos los workflows son YAML válido y tienen nombre', () => {
  for (const name of archivos) {
    const { doc, triggers } = datos(name);
    assert.ok(doc, `${name}: no se pudo parsear`);
    assert.equal(typeof doc.name, 'string', `${name}: falta name`);
    assert.ok(triggers, `${name}: falta on:`);
    assert.ok(doc.jobs && Object.keys(doc.jobs).length, `${name}: falta jobs`);
  }
});

test('el default de un input choice está entre sus options', () => {
  const problemas = [];
  for (const name of archivos) {
    const { triggers } = datos(name);
    const dispatch = triggers?.workflow_dispatch;
    const inputs = dispatch?.inputs || {};
    for (const [input, spec] of Object.entries(inputs)) {
      if (!spec || spec.type !== 'choice') continue;
      const options = Array.isArray(spec.options) ? spec.options : [];
      if (!options.length) problemas.push(`${name}: ${input} es choice sin options`);
      if (spec.default !== undefined && !options.includes(spec.default)) {
        problemas.push(`${name}: ${input} tiene default «${spec.default}» fuera de ${JSON.stringify(options)}`);
      }
    }
  }
  assert.deepEqual(problemas, [], `Workflows inválidos para GitHub:\n${problemas.join('\n')}`);
});

test('el aportador del día a día se lanza con un clic y funciona solo', () => {
  const { doc, triggers } = datos('aportar-umbra.yml');
  // Un clic: sin formulario de inputs.
  assert.equal(triggers.workflow_dispatch?.inputs ?? null, null, 'no debe pedir datos al pulsar RUN');
  // Se ejecuta solo dos veces al día.
  const crons = (triggers.schedule || []).map(entrada => entrada.cron).filter(Boolean);
  assert.equal(crons.length, 1);
  assert.match(crons[0], /^\d+ \d+(\/\d+)?,[\d,]+ \* \* \*$|^\d+ \*\/\d+ \* \* \*$/);
  // Y también al guardar la cola.
  const paths = [].concat(triggers.push?.paths || []);
  assert.ok(paths.includes('aportes.txt'), 'guardar aportes.txt debe disparar el aporte');
});

test('los modos por defecto son los seguros', () => {
  const { doc } = datos('aportar-umbra.yml');
  const pasos = Object.values(doc.jobs)[0].steps;
  const ejecuta = pasos.find(paso => paso.name === 'Ejecutar el aportador');
  assert.ok(ejecuta, 'falta el paso que ejecuta el aportador');
  const env = ejecuta.env || {};
  assert.match(String(env.UMBRA_MODO), /auto/, 'el modo por defecto debe elegir títulos solo');
  assert.match(String(env.UMBRA_MODO), /auto-publicar/, 'el modo por defecto debe publicar');
  assert.equal(env.UMBRA_CALIDADES, '2160p,1080p', 'fijo: nada por debajo de 1080p');
  assert.match(String(env.UMBRA_ANIO_MIN), /1913/);
  assert.match(String(env.UMBRA_ANIO_MAX), /2037/);
  // Publicar nunca puede ser el valor por defecto.
  // Publicar es el comportamiento pedido; sigue siendo `auto` (nunca a ciegas).
});

test('lo ya aportado se guarda aunque el trabajo acabe en rojo', () => {
  const { doc } = datos('aportar-umbra.yml');
  const { steps } = Object.values(doc.jobs)[0];
  const indice = usa => steps.findIndex(paso => String(paso.uses || '').startsWith(usa));
  const ejecuta = steps.findIndex(paso => paso.name === 'Ejecutar el aportador');
  const recupera = indice('actions/cache/restore@');
  const guarda = indice('actions/cache/save@');
  assert.ok(recupera !== -1 && recupera < ejecuta && ejecuta < guarda, 'recuperar → ejecutar → guardar');
  assert.match(String(steps[guarda].if), /always\(\)/, 'un título fallido no puede borrar la memoria de los demás');
  // Una clave de caché no se puede reescribir: «Re-run» necesita la suya.
  assert.match(steps[guarda].with.key, /run_attempt/);
  assert.equal(steps[guarda].with.path, steps[ejecuta].env.UMBRA_ESTADO);
  assert.equal(steps[recupera].with.path, steps[ejecuta].env.UMBRA_ESTADO);
});

test('los dos aportadores filtran igual', () => {
  const [auto, manual] = ['aportar-umbra.yml', 'aportar-manual.yml'].map(name => Object.values(datos(name).doc.jobs)[0].steps
    .find(paso => paso.name === 'Ejecutar el aportador').env);
  for (const clave of ['UMBRA_IDIOMAS', 'UMBRA_PERMITIR_SIN_IDIOMA', 'UMBRA_SOLO_ESPANOL', 'UMBRA_PURGAR_NO_ESPANOL', 'UMBRA_BORRAR_DUPLICADOS', 'UMBRA_CALIDADES', 'UMBRA_MIN_SEEDERS', 'UMBRA_ANIO_MIN', 'UMBRA_ANIO_MAX', 'UMBRA_BASE_URL', 'UMBRA_REMUXDB', 'TORRENTCLAW_API_KEY']) {
    assert.ok(auto[clave], `falta ${clave}`);
    assert.equal(manual[clave], auto[clave], clave);
  }
});

test('ningún workflow lleva la cookie escrita', () => {
  for (const name of archivos) {
    const texto = leer(name);
    // Un valor real tiene 20+ caracteres tras el `=`; aquí solo se busca el nombre.
    assert.equal(/__Host-umbra=\s*[A-Za-z0-9_\-]{20,}/.test(texto), false, `${name}: cookie literal`);
    assert.equal(/umbra_entrance_seen=\s*\d/.test(texto) && /Cookie:\s*__Host/.test(texto), false, `${name}: cookie literal`);
    for (const linea of texto.split(/\r?\n/)) {
      if (!/^\s*UMBRA_COOKIE\s*:/.test(linea)) continue;
      assert.match(linea, /secrets\.UMBRA_COOKIE/, `${name}: UMBRA_COOKIE debe venir del secreto`);
    }
  }
});

test('el aportador publica la huella de la cookie y nunca deja el informe vacío', () => {
  const texto = leer('aportar-umbra.yml');
  // La huella permite comprobar que el secreto es el recién copiado.
  assert.match(texto, /::notice::UMBRA_COOKIE huella \$\{?\(?printf/);
  assert.match(texto, /sha256sum \| cut -c1-12/);
  // Si el script muere, se escribe un informe mínimo para el artefacto.
  assert.match(texto, /terminó sin escribir informe/);
});

test('la sesión que UMBRA renueva pasa a la ejecución siguiente', () => {
  for (const name of ['aportar-umbra.yml', 'aportar-manual.yml', 'sonda-umbra.yml']) {
    const { steps } = Object.values(datos(name).doc.jobs)[0];
    const usa = steps.findIndex(paso => paso.env?.UMBRA_SESION);
    const ruta = steps[usa]?.env.UMBRA_SESION;
    const cache = tipo => steps.findIndex(paso => String(paso.uses || '').startsWith(`actions/cache/${tipo}@`) && paso.with.path === ruta);
    assert.ok(ruta && cache('restore') !== -1 && cache('restore') < usa && usa < cache('save'), `${name}: recuperar → usar → guardar`);
    assert.match(steps[cache('save')].if, /always\(\)/, name);
    assert.equal(steps[cache('restore')].with['restore-keys'].trim(), 'umbra-sesion-', name);
  }
  // Una rama no puede devolverle la sesión al aportador: ahí la sonda va sin cookie.
  const { steps } = Object.values(datos('sonda-umbra.yml').doc.jobs)[0];
  assert.match(steps.find(paso => paso.env?.UMBRA_SESION).env.UMBRA_COOKIE, /default_branch/);
});
