// Vigilante de BABYMETAL Radar (se ejecuta en GitHub Actions)
// 1) Revisa las noticias oficiales de babymetal.com y crea avisos para lo relevante.
// 2) Envía una notificación push por cada aviso nuevo de alerts.json
//    (tanto los suyos como los que añade Claude cada día).
import fs from 'node:fs';
import webpush from 'web-push';

const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const write = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2) + '\n');

const NEWS = [
  'https://babymetal.com/mob/news/diarKiji.php?site=TO&ima=1951&cd=NEWS_TO&lang=en',
  'https://babymetal.com/mob/news/diarKiji.php?site=TO&ima=1951&cd=NEWS_TO&lang=ja',
];
const KEYWORDS = /JAPAN|TICKET|PRE-?ORDER|PRE-?SALE|PRE-?RESERVE|LOTTERY|THE ONE|FAN ?CLUB|GENERAL SALE|RESALE|SUPER MOSH|MOSH.?SH|LEGEND|ARENA|DOME|ZEPP|BUDOKAN|TOKYO|OSAKA|NAGOYA|SAITAMA|YOKOHAMA|FUKUOKA|MAKUHARI|SPAIN|MADRID|BARCELONA|先行|チケット|抽選|公演|会員|リセール|一般発売|受付/i;
const IGNORE = /MERCHANDISE|GOODS|グッズ|PRIVACY|MAINTENANCE|メンテナンス/i;

function tipoYResumen(t) {
  if (/THE ONE.*(PRE-?ORDER|LOTTERY|PRE-?SALE)|THE ONE先行/i.test(t)) return ['sorteo', "Sorteo de THE ONE abierto (aquí salen las SUPER Mosh'sh Pit)"];
  if (/GENERAL SALE|一般発売/i.test(t)) return ['venta', 'Venta general de entradas'];
  if (/RESALE|リセール/i.test(t)) return ['venta', 'Reventa oficial de entradas'];
  if (/PRE-?ORDER|PRE-?RESERVE|LOTTERY|PRE-?SALE|先行|抽選|受付/i.test(t)) return ['sorteo', 'Preventa o sorteo de entradas abierto'];
  if (/LEGEND/i.test(t)) return ['especial', 'Novedad de un show LEGEND'];
  if (/THE ONE|会員|FAN ?CLUB/i.test(t)) return ['anuncio', 'Novedad del club THE ONE'];
  return ['concierto', 'Anuncio de concierto'];
}

function parse(html) {
  const out = [];
  const re = /<a[^>]+href=["']([^"']*diarKijiShw\.php[^"']*?[?&](?:amp;)?id=(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    let [, href, id, text] = m;
    text = text.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    href = href.replace(/&amp;/g, '&');
    if (!/^https?:/.test(href)) href = href.startsWith('/') ? 'https://babymetal.com' + href : 'https://babymetal.com/mob/news/' + href;
    if (text) out.push({ id, href, text });
  }
  return out;
}

const madrid = () => new Date().toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

const state = read('state.json', { seenNews: [], sent: [] });
state.seenNews ||= []; state.sent ||= [];
const data = read('alerts.json', { alertas: [] });
data.alertas ||= [];
const subs = read('subs.json', []);

// 1) Noticias oficiales
const firstRun = state.seenNews.length === 0;
let items = [];
for (const url of NEWS) {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (BABYMETAL Radar)' } });
    if (r.ok) items.push(...parse(await r.text()));
    else console.log('HTTP', r.status, url);
  } catch (e) { console.log('Error al leer', url, e.message); }
}
console.log('Noticias leídas:', items.length);
for (const it of items) {
  if (state.seenNews.includes(it.id)) continue;
  state.seenNews.push(it.id);
  if (firstRun || IGNORE.test(it.text) || !KEYWORDS.test(it.text)) continue;
  const id = 'web-' + it.id;
  if (data.alertas.some((a) => a.id === id)) continue;
  const [tipo, frase] = tipoYResumen(it.text);
  data.alertas.unshift({
    id, tipo, titulo: frase, creado: today(),
    resumen: 'Anuncio oficial: ' + it.text,
    pasos: ['Abre el anuncio oficial y mira las fechas del plazo', 'Si es un sorteo de THE ONE, entra con tu cuenta y apúntate cuanto antes', 'Claude revisará los detalles en su próxima pasada y añadirá los pasos exactos'],
    enlaces: [{ texto: 'Abrir anuncio oficial', url: it.href }],
  });
}
state.seenNews = state.seenNews.slice(-500);

// Caducar: avisos con plazo vencido y anuncios automáticos de más de 14 días
const hoy = today();
const limite = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
data.alertas = data.alertas.filter((a) => !(a.plazo && a.plazo < hoy) && !(a.id?.startsWith('web-') && a.creado && a.creado < limite));

// 2) Enviar notificaciones de avisos nuevos
const pub = process.env.VAPID_PUBLIC || 'BLq4fiZfcmPL1OFYiKaXcEmkq3WaJrHjGeb_dAX8YnXFhYOPOeTMXNm5acRPzUWhT8EZ1SiYlpCjFenUG8uzTZs', priv = process.env.VAPID_PRIVATE;
const pendientes = data.alertas.filter((a) => a.id && !state.sent.includes(a.id));
if (pendientes.length && subs.length && pub && priv) {
  webpush.setVapidDetails('mailto:radar@example.com', pub, priv);
  const vivos = [];
  for (const s of subs) {
    let ok = true;
    for (const a of pendientes) {
      const plazo = a.plazo ? ' · hasta el ' + a.plazo.split('-').slice(1).reverse().join('/') : '';
      const body = ('🦊 ' + a.titulo + plazo).slice(0, 140);
      try {
        await webpush.sendNotification(s, JSON.stringify({ id: a.id, title: 'BABYMETAL Radar', body }), { TTL: 86400, urgency: 'high' });
        console.log('Enviado', a.id);
      } catch (e) {
        console.log('Fallo al enviar', a.id, e.statusCode, e.body);
        if (e.statusCode === 404 || e.statusCode === 410) { ok = false; break; }
      }
    }
    if (ok) vivos.push(s);
  }
  if (vivos.length !== subs.length) write('subs.json', vivos);
  for (const a of pendientes) state.sent.push(a.id);
} else if (pendientes.length) {
  console.log('Hay avisos pendientes pero faltan suscripciones o claves; se enviarán cuando estén.');
}
state.sent = state.sent.slice(-500);

data.actualizado = madrid();
write('alerts.json', data);
write('state.json', state);
