import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getProfiles, getActiveProfile, createProfile, setActiveProfile, getFavorites, toggleFavorite, saveContinueWatching, getContinueWatching, removeContinueWatching } from '../public/js/store.js';

function storage() {
  const data = new Map();
  globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  return data;
}

test('perfiles conservan favoritos anteriores y aíslan listas e historial', () => {
  const data = storage();
  data.set('streamflix.favorites.v1', JSON.stringify([{ id: 'old', name: 'Anterior' }]));
  assert.equal(getFavorites()[0].id, 'old');
  const profile = createProfile('  Ana  ');
  assert.equal(profile.name, 'Ana');
  assert.equal(setActiveProfile(profile.id), true);
  assert.deepEqual(getFavorites(), []);
  toggleFavorite({ id: 'new', type: 'movie', name: 'Nueva' });
  saveContinueWatching({ id: 'new', type: 'movie' });
  assert.equal(getFavorites().length, 1);
  assert.equal(getContinueWatching().length, 1);
  setActiveProfile('default');
  assert.equal(getFavorites()[0].id, 'old');
  assert.equal(getContinueWatching().length, 0);
  setActiveProfile(profile.id);
  removeContinueWatching('new', 'movie');
  assert.deepEqual(getContinueWatching(), []);
  assert.equal(getFavorites().length, 1);
});

test('máximo de cinco perfiles, nombres limitados y selección validada', () => {
  storage();
  assert.equal(createProfile('  '), null);
  assert.equal(createProfile('a'.repeat(100)).name.length, 24);
  for (let i = 0; i < 3; i++) assert.ok(createProfile(`Perfil ${i}`));
  assert.equal(getProfiles().length, 5);
  assert.equal(createProfile('Sexto'), null);
  assert.equal(setActiveProfile('no-existe'), false);
  assert.equal(getActiveProfile().id, 'default');
});

test('datos de perfiles corruptos no rompen el perfil por defecto', () => {
  const data = storage();
  data.set('streamflix.profiles.v1', '{bad');
  assert.equal(getProfiles().length, 1);
  data.set('streamflix.profiles.v1', JSON.stringify([null, {}, { id: 4, name: 'bad' }]));
  assert.equal(getProfiles().length, 1);
});
