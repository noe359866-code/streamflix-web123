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
  assert.match(String(env.UMBRA_CALIDADES), /2160p,1080p,720p/);
  assert.match(String(env.UMBRA_ANIO_MIN), /1913/);
  assert.match(String(env.UMBRA_ANIO_MAX), /2037/);
  // Publicar nunca puede ser el valor por defecto.
  assert.equal(/publicar/.test(String(env.UMBRA_MODO)), false);
});

test('ningún workflow lleva la cookie escrita', () => {
  for (const name of archivos) {
    const texto = leer(name);
    assert.equal(/__Host-umbra\s*=|umbra_entrance_seen\s*=/.test(texto), false, `${name}: cookie literal`);
    for (const linea of texto.split(/\r?\n/)) {
      if (!/^\s*UMBRA_COOKIE\s*:/.test(linea)) continue;
      assert.match(linea, /secrets\.UMBRA_COOKIE/, `${name}: UMBRA_COOKIE debe venir del secreto`);
    }
  }
});
