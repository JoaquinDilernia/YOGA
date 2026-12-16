// Mails de entrada (clases) y de gift card. Un solo mail por orden: si trae las dos cosas, van las dos secciones.
// HTML de mail: tablas y estilos en línea (Gmail y Outlook ignoran <style> y flex), con versión en texto plano.
// Cada tienda tiene su paleta (sacada del logo) y su logo arriba.
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const THEMES = {
  perritos: { bg: '#f3e7d9', soft: '#faf4ec', ink: '#5b3a2e', accent: '#7fb3b3', animal: 'perritos', emoji: '🐶', ig: 'yogaypatitas', wa: '5491177436493' },
  gatitos: { bg: '#f4cfc7', soft: '#fbefeb', ink: '#5a3d30', accent: '#8fbcbc', animal: 'gatitos', emoji: '🐱', ig: 'yogaygatitos', wa: '5491151106273' },
};
const DEFAULT_THEME = { bg: '#f3e7d9', soft: '#faf4ec', ink: '#4a3b33', accent: '#7fb3b3', animal: '', emoji: '', ig: '', wa: '' };
export const themeFor = (key) => THEMES[key] || DEFAULT_THEME;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 }).format(n);
const firstName = (name) => (name || '').trim().split(/\s+/)[0] || '';
// '2027-10-29' -> '29 de octubre de 2027'
const longDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} de ${MONTHS[m - 1]} de ${y}`;
};
const mapsUrl = (place) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.replace(/[()•]/g, ' ')} Buenos Aires`)}`;
const FONT = "font-family:'Helvetica Neue',Helvetica,Arial,sans-serif";

const p = (html, extra = '') => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;${extra}">${html}</p>`;
const label = (t, th) => `<div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${th.ink};opacity:.6;margin:0 0 2px">${esc(t)}</div>`;

// Entrada con forma de ticket: franja de color a la izquierda y los datos en grande
function classBlock(c, th) {
  const cell = (t, v, link) => `<td style="padding:0 16px 14px 0;vertical-align:top">${label(t, th)}<div style="font-size:16px;font-weight:bold;color:${th.ink}">${link ? `<a href="${esc(link)}" style="color:${th.ink};text-decoration:underline">${esc(v)}</a>` : esc(v)}</div></td>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;margin:0 0 16px;background:${th.soft};border:1px solid ${th.bg};border-radius:14px">
<tr><td width="10" style="background:${th.accent};border-radius:14px 0 0 14px;font-size:0">&nbsp;</td>
<td style="padding:18px 18px 4px">
<div style="font-size:19px;font-weight:bold;color:${th.ink};margin:0 0 14px">${esc(c.title)}</div>
<table role="presentation" cellpadding="0" cellspacing="0"><tr>${[c.time && cell('Horario', c.time), cell('Entradas', String(c.qty))].filter(Boolean).join('')}</tr>
${c.place ? `<tr>${cell('Lugar', c.place, mapsUrl(c.place))}</tr>` : ''}</table>
</td></tr></table>`;
}

// Lo que vale el código: en entradas si lo sabemos ("vale 2 entradas · $ 69.800"), si no en plata
const worth = (c) => (c.entries ? `vale ${c.entries} ${c.entries === 1 ? 'entrada' : 'entradas'} · ${money(c.value)}` : money(c.value));

// Gift card: el código grande, separado del resto, listo para copiar o reenviar
function couponBlock(c, th) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:${th.bg};border-radius:16px">
<tr><td align="center" style="padding:22px 18px">
<div style="font-size:13px;color:${th.ink};margin:0 0 4px">🎁 ${esc(c.label)} · ${esc(worth(c))}</div>
<div style="display:inline-block;margin:8px 0;padding:12px 22px;background:#ffffff;border:2px dashed ${th.ink};border-radius:12px;font-family:Consolas,Menlo,'Courier New',monospace;font-size:26px;letter-spacing:4px;font-weight:bold;color:${th.ink}">${esc(c.code)}</div>
<div style="font-size:12px;color:${th.ink};opacity:.75;margin-top:4px">Válido hasta el ${esc(longDate(c.endDate))} · un solo uso</div>
</td></tr></table>`;
}

const steps = (items, th) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px">${items.map((t, i) => `<tr><td style="vertical-align:top;padding:0 10px 10px 0"><div style="width:24px;height:24px;line-height:24px;text-align:center;border-radius:12px;background:${th.accent};color:#ffffff;font-size:13px;font-weight:bold">${i + 1}</div></td><td style="vertical-align:top;padding:2px 0 10px;font-size:15px;line-height:1.5">${t}</td></tr>`).join('')}</table>`;

const classText = (c) => [`- ${c.title}`, c.time && `  Horario: ${c.time}`, c.place && `  Lugar: ${c.place}`, `  Entradas: ${c.qty}`].filter(Boolean).join('\n');

// entry: { name, orderNumber, classes: [{ title, time, place, qty }], coupons: [{ code, value, label, endDate }] }
// store: { key, name, url, logo } · hidePlace: sin la dirección (cuando la sede está a confirmar)
export function renderMail(store, entry, { hidePlace = false } = {}) {
  if (hidePlace) entry = { ...entry, classes: entry.classes.map((c) => ({ ...c, place: '' })) };
  const th = themeFor(store.key);
  const hasClasses = entry.classes.length > 0;
  const hasGifts = entry.coupons.length > 0;
  const hi = firstName(entry.name);
  const shopUrl = store.url || '';
  const shopLabel = shopUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');

  const subject = hasClasses
    ? `Tu entrada para ${store.name}${entry.classes.length === 1 ? ` · ${entry.classes[0].title}` : ''}`
    : `Tu gift card de ${store.name}`;

  const html = [];
  const text = [];
  html.push(`<p style="margin:0 0 6px;font-size:24px;font-weight:bold;color:${th.ink}">¡Hola${hi ? ` ${esc(hi)}` : ''}! ${th.emoji}</p>`);
  text.push(`¡Hola${hi ? ` ${hi}` : ''}!`, '');

  if (hasClasses) {
    html.push(p(`Gracias por tu compra, ya tenés tu lugar${th.animal ? ` con los ${th.animal}` : ''}. Esta es tu entrada:`));
    html.push(...entry.classes.map((c) => classBlock(c, th)));
    html.push(`<div style="font-size:16px;font-weight:bold;color:${th.ink};margin:6px 0 10px">Antes de venir</div>`);
    html.push(steps(['Llegá 10 minutos antes para arrancar puntuales.', 'Vení con ropa cómoda.', 'Al llegar, mostrá este mail o decí tu nombre.'], th));
    text.push('Gracias por tu compra, ya tenés tu lugar. Esta es tu entrada:', '', ...entry.classes.map(classText), '');
    text.push('Antes de venir:', '- Te recomendamos llegar 10 minutos antes para arrancar puntuales.', '- Vení con ropa cómoda.', '- Al llegar, mostrá este mail o decí tu nombre.', '');
  }

  if (hasGifts) {
    const one = entry.coupons.length === 1;
    html.push(p(`${hasClasses ? 'Y acá' : 'Gracias por tu compra. Acá'} ${one ? 'está tu gift card' : 'están tus gift cards'} para regalar. Podés reenviarle este mail a quien se la regales:`, hasClasses ? 'margin-top:8px' : ''));
    html.push(...entry.coupons.map((c) => couponBlock(c, th)));
    html.push(`<div style="font-size:16px;font-weight:bold;color:${th.ink};margin:6px 0 10px">Cómo se usa</div>`);
    html.push(steps([
      `Entrar a ${shopUrl ? `<a href="${esc(shopUrl)}" style="color:${th.ink};font-weight:bold">${esc(shopLabel)}</a>` : 'la tienda'} y elegir fecha y horario.`,
      'En el carrito, cargar el código en <strong>"Cupón de descuento"</strong>.',
      `¡Listo! Llega la entrada por mail${th.animal ? ` y nos vemos con los ${th.animal}` : ''}.`,
    ], th));
    text.push(`${one ? 'Código de tu gift card' : 'Códigos de tus gift cards'} para regalar:`, '');
    for (const c of entry.coupons) text.push(`- ${c.code} · ${c.label} · ${worth(c)} · válido hasta el ${longDate(c.endDate)}, un solo uso`);
    text.push('', 'Cómo se usa:', `1. Entrar a ${shopUrl || 'la tienda'} y elegir fecha y horario.`, '2. En el carrito, cargar el código en "Cupón de descuento".', '');
  }

  const button = shopUrl && hasGifts
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 22px"><tr><td style="background:${th.ink};border-radius:24px"><a href="${esc(shopUrl)}" style="display:inline-block;padding:12px 26px;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none">Elegir fecha</a></td></tr></table>`
    : '';
  html.push(button);
  html.push(p('Si tenés alguna consulta, respondé este mail.'));
  html.push(p(`¡Nos vemos!<br><strong style="color:${th.ink}">${esc(store.name)}</strong>`, 'margin:0'));
  text.push('Si tenés alguna consulta, respondé este mail.', '', '¡Nos vemos!', store.name, '', `Orden #${entry.orderNumber}`);

  const links = [
    th.ig && `<a href="https://www.instagram.com/${th.ig}/" style="color:${th.ink};text-decoration:none">Instagram @${th.ig}</a>`,
    th.wa && `<a href="https://wa.me/${th.wa}" style="color:${th.ink};text-decoration:none">WhatsApp</a>`,
    shopUrl && `<a href="${esc(shopUrl)}" style="color:${th.ink};text-decoration:none">${esc(shopLabel)}</a>`,
  ].filter(Boolean).join(' &nbsp;·&nbsp; ');

  const logo = store.logo
    ? `<img src="${esc(store.logo)}" width="96" height="96" alt="${esc(store.name)}" style="display:block;margin:0 auto 10px;width:96px;height:96px;border-radius:48px;border:3px solid #ffffff">`
    : '';

  const body = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${th.bg};${FONT};color:${th.ink}">
<div style="display:none;max-height:0;overflow:hidden">${esc(hasClasses ? 'Tu lugar está confirmado. Acá tenés tu entrada.' : 'Acá está el código de tu gift card para regalar.')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${th.bg}"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td align="center" style="padding:0 0 18px">${logo}<div style="font-size:20px;font-weight:bold;letter-spacing:.5px;color:${th.ink}">${esc(store.name)}</div></td></tr>
<tr><td style="background:#ffffff;border-radius:22px;padding:30px 26px;color:${th.ink}">
${html.join('\n')}
</td></tr>
<tr><td align="center" style="padding:18px 8px 4px;font-size:13px;color:${th.ink}">${links}</td></tr>
<tr><td align="center" style="padding:4px 8px;font-size:12px;color:${th.ink};opacity:.6">Orden #${esc(entry.orderNumber)}</td></tr>
</table></td></tr></table></body></html>`;

  return { subject, html: body, text: text.join('\n') };
}
