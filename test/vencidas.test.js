import { describe, expect, it, vi } from 'vitest';
import { classStartsAt, unpublishPastClasses } from '../src/vencidas.js';

const store = { key: 'perritos', name: 'Yoga y Patitas', id: '123', token: 't' };
const product = (id, name, times, published = true) => ({
  id, name: { es: name }, published,
  variants: times.map((t, i) => ({ id: id * 10 + i, values: t ? [{ es: t }] : [] })),
});

function fakeTn(products) {
  const puts = [];
  const fetchFn = vi.fn(async (url, opts = {}) => {
    if (opts.method === 'PUT') {
      puts.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
    }
    return { ok: true, status: 200, json: async () => products, text: async () => '' };
  });
  return { fetchFn, puts };
}

describe('clases vencidas', () => {
  it('la clase arranca en el último horario del día, en hora argentina', () => {
    const p = product(1, 'Sábado 5 de Diciembre • Palermo', ['10:30–11:30', '13:00–14:00']);
    expect(classStartsAt(p, new Date('2026-12-11T12:00:00Z')).toISOString()).toBe('2026-12-05T16:00:00.000Z');
  });

  it('sin fecha en el nombre (gift cards) no es una clase', () => {
    expect(classStartsAt(product(2, 'Gift Card Navideña', [null]), new Date())).toBeNull();
  });

  it('despublica solo las clases publicadas cuyo último horario ya empezó', async () => {
    const now = new Date('2026-12-05T15:30:00Z'); // sábado 5/12, 12:30 en Argentina
    const { fetchFn, puts } = fakeTn([
      product(1, 'Domingo 22 de Noviembre • Recoleta', ['13:00–14:00']), // vencida
      product(2, 'Sábado 5 de Diciembre • Palermo', ['10:30–11:30', '13:00–14:00']), // hoy, falta el turno de las 13
      product(3, 'Sábado 28 de Noviembre • Palermo', ['11:45–12:45'], false), // vencida pero ya despublicada
      product(4, 'Domingo 6 de Diciembre • Palermo', ['11:45–12:45']), // futura
      product(5, 'Gift Card Cumpleaños', [null]),
    ]);
    const log = { info: vi.fn(), error: vi.fn() };
    const done = await unpublishPastClasses({ stores: [store], fetchFn, now: () => now, log });
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toBe('https://api.tiendanube.com/v1/123/products/1');
    expect(puts[0].body).toEqual({ published: false });
    expect(done).toEqual([{ store: 'perritos', id: 1, name: 'Domingo 22 de Noviembre • Recoleta' }]);
  });

  it('una vez empezado el último turno del día, la clase se despublica', async () => {
    const now = new Date('2026-12-05T16:01:00Z'); // 13:01 en Argentina
    const { fetchFn, puts } = fakeTn([product(2, 'Sábado 5 de Diciembre • Palermo', ['10:30–11:30', '13:00–14:00'])]);
    await unpublishPastClasses({ stores: [store], fetchFn, now: () => now, log: { info() {}, error() {} } });
    expect(puts).toHaveLength(1);
  });

  it('si una tienda falla sigue con las demás', async () => {
    const now = new Date('2026-12-11T12:00:00Z');
    const fetchFn = vi.fn(async (url, opts = {}) => {
      if (url.includes('/v1/1/')) return { ok: false, status: 402, json: async () => ({}), text: async () => 'Payment Required' };
      if (opts.method === 'PUT') return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
      return { ok: true, status: 200, json: async () => [product(7, 'Sábado 5 de Diciembre • Palermo', ['10:30–11:30'])], text: async () => '' };
    });
    const log = { info: vi.fn(), error: vi.fn() };
    const done = await unpublishPastClasses({ stores: [{ ...store, id: '1', key: 'a' }, { ...store, id: '2', key: 'b' }], fetchFn, now: () => now, log });
    expect(done).toEqual([{ store: 'b', id: 7, name: 'Sábado 5 de Diciembre • Palermo' }]);
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});
