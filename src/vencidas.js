// Clases vencidas: cada producto de Tienda Nube es una fecha de clase. Cuando empieza el último horario
// de ese día, el producto se despublica para que nadie compre una entrada para una clase que ya pasó
// (pasó con la orden #261: compraron el 1/12 la clase del 22/11 y les llegó esa entrada).
import { parseProductName, productName, tnGetAll } from './tiendanube.js';

const UA = 'Turnos Panel (TechDI)';
const AR_OFFSET_HOURS = 3; // Argentina es UTC-3 todo el año

const startMinutes = (text = '') => {
  const m = String(text).match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// Momento en que empieza el último horario de la clase (o el fin del día si no hay horarios), o null si no es una clase
export function classStartsAt(product, now) {
  const { date } = parseProductName(productName(product), now);
  if (!date) return null;
  const times = (product.variants || [])
    .flatMap((v) => (v.values || []).map((x) => startMinutes(x.es || Object.values(x)[0])))
    .filter((m) => m != null);
  const minutes = times.length ? Math.max(...times) : 23 * 60 + 59;
  const [y, mo, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d, AR_OFFSET_HOURS) + minutes * 60_000);
}

export async function unpublishPastClasses({ stores, fetchFn = fetch, now = () => new Date(), log = console }) {
  const done = [];
  for (const store of stores) {
    try {
      const products = await tnGetAll(store, 'products', 'id,name,published,variants', fetchFn);
      const at = now();
      for (const p of products) {
        if (!p.published) continue;
        const starts = classStartsAt(p, at);
        if (!starts || starts > at) continue;
        const res = await fetchFn(`https://api.tiendanube.com/v1/${store.id}/products/${p.id}`, {
          method: 'PUT',
          headers: { Authentication: `bearer ${store.token}`, 'User-Agent': UA, 'Content-Type': 'application/json' },
          body: JSON.stringify({ published: false }),
        });
        if (!res.ok) throw new Error(`no se pudo despublicar ${p.id}: Tienda Nube ${res.status} ${await res.text()}`);
        done.push({ store: store.key, id: p.id, name: productName(p) });
        log.info(`[vencidas:${store.key}] despublicada "${productName(p)}" (ya empezó)`);
      }
    } catch (err) {
      log.error(`[vencidas:${store.key}] no se pudieron revisar las clases:`, err.message);
    }
  }
  return done;
}
